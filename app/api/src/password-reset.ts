/**
 * Forgot-password: SMS a one-time code through the existing SHSMS account, then set a new password.
 * Uses the platform SMS token already stored in settings (`sms.token`) and the documented
 * POST https://shsms.ir/api/v1/sms/send-text endpoint. Never logs the code or the API key.
 */
import { BadRequestException, Body, Controller, Injectable, Logger, Post, Req } from '@nestjs/common';
import { createHash, randomInt, timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import * as bcrypt from 'bcryptjs';
import { env } from './env';
import { PrismaService } from './prisma.service';
import { consumeCaptcha, forgetUser, Public } from './auth';
import { readSetting } from './tenant-settings';

const SHSMS_SEND_TEXT = 'https://shsms.ir/api/v1/sms/send-text';
const CODE_TTL_MS = 5 * 60e3;
const RESEND_MS = 60e3;
const MAX_ATTEMPTS = 5;

type Challenge = { hash: string; exp: number; attempts: number; sentAt: number };

const challenges = new Map<string, Challenge>();
const ipHits = new Map<string, { n: number; first: number }>();

export function normalizeIranMobile(raw: unknown): string {
  let d = String(raw || '').replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/\D/g, '');
  if (d.startsWith('0098')) d = d.slice(4);
  if (d.startsWith('98') && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith('9')) d = '0' + d;
  return /^09\d{9}$/.test(d) ? d : '';
}

export function hashResetCode(username: string, code: string): string {
  return createHash('sha256').update(env.jwtSecret + '|reset|' + username + '|' + code).digest('hex');
}

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function latinDigits(s: string) {
  return String(s || '').replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/\D/g, '');
}

@Injectable()
export class PasswordResetService {
  private log = new Logger('PasswordReset');
  constructor(private db: PrismaService) {}

  private prune() {
    const now = Date.now();
    for (const [k, v] of challenges) if (v.exp < now) challenges.delete(k);
    for (const [k, v] of ipHits) if (now - v.first > 600e3) ipHits.delete(k);
  }

  private hitIp(ip: string) {
    const now = Date.now();
    const cur = ipHits.get(ip);
    const row = !cur || now - cur.first > 600e3 ? { n: 0, first: now } : cur;
    row.n++;
    ipHits.set(ip, row);
    if (row.n > 8) throw new BadRequestException('تعداد درخواست‌ها زیاد است؛ چند دقیقه بعد دوباره تلاش کنید');
  }

  private async platformToken(): Promise<string> {
    const sms = await readSetting(this.db, 'sms', null);
    return String((sms as any)?.token || '').trim();
  }

  /** Send a 6-digit code when the account has a stored mobile. Response never includes the code. */
  async request(usernameRaw: string, ip: string) {
    this.prune();
    this.hitIp(ip || 'unknown');
    const username = String(usernameRaw || '').trim().toLowerCase();
    const generic = { ok: true, message: 'اگر برای این حساب شماره موبایل ثبت شده باشد، کد پیامک می‌شود.' };
    if (!username || username.length > 40) return generic;

    const user = await this.db.user.findUnique({ where: { username } });
    if (!user || !user.active) return generic;
    const phone = normalizeIranMobile(user.phone);
    if (!phone) {
      await this.db.auditLog.create({
        data: { userId: user.id, userName: user.name, action: 'password.reset.nophone', target: 'auth', detail: { ip } as any },
      }).catch(() => {});
      return generic;
    }

    const prev = challenges.get(username);
    if (prev && Date.now() - prev.sentAt < RESEND_MS) {
      throw new BadRequestException('کد قبلی هنوز معتبر است؛ یک دقیقه بعد دوباره درخواست کنید');
    }

    const token = await this.platformToken();
    if (!token) throw new BadRequestException('کلید SHSMS سامانه برای ارسال پیامک تنظیم نشده است');

    const code = String(randomInt(100000, 1000000));
    const body = 'کد بازیابی رمز سامانه نورون: ' + code + '\nلغو11';
    let ok = false, httpCode = 0, errText = '';
    try {
      const r = await fetch(SHSMS_SEND_TEXT, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'X-API-Key': token, Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ receptor: phone, body }),
        signal: AbortSignal.timeout(15000),
      });
      httpCode = r.status;
      const d: any = await r.json().catch(() => null);
      ok = r.status === 202 || (r.ok && !(d && d.status === false));
      if (!ok) errText = (d && (d.message || d.error)) ? String(d.message || d.error).slice(0, 160) : ('HTTP ' + r.status);
    } catch (e) {
      errText = (e as Error).name === 'TimeoutError' ? 'timeout' : 'network';
    }

    await this.db.auditLog.create({
      data: {
        userId: user.id, userName: user.name, action: ok ? 'password.reset.sms' : 'password.reset.smsfail',
        target: 'auth', detail: { ip, phoneTail: phone.slice(-4), httpCode, error: ok ? undefined : errText } as any,
      },
    }).catch(() => {});

    if (!ok) {
      this.log.warn('SHSMS reset SMS failed http=' + httpCode);
      throw new BadRequestException('ارسال پیامک انجام نشد؛ بعداً دوباره تلاش کنید');
    }

    challenges.set(username, { hash: hashResetCode(username, code), exp: Date.now() + CODE_TTL_MS, attempts: 0, sentAt: Date.now() });
    return { ok: true, message: 'کد به موبایل ثبت‌شده این حساب پیامک شد.', phoneTail: phone.slice(-4) };
  }

  async confirm(usernameRaw: string, codeRaw: string, passwordRaw: string, ip: string) {
    this.prune();
    this.hitIp(ip || 'unknown');
    const username = String(usernameRaw || '').trim().toLowerCase();
    const code = latinDigits(codeRaw);
    const password = String(passwordRaw || '');
    if (password.length < 6) throw new BadRequestException('رمز عبور حداقل ۶ کاراکتر باشد');
    if (!/^\d{6}$/.test(code)) throw new BadRequestException('کد پیامک ۶ رقم است');

    const row = challenges.get(username);
    if (!row || row.exp < Date.now()) throw new BadRequestException('کد منقضی شده است؛ دوباره درخواست کنید');
    row.attempts++;
    if (row.attempts > MAX_ATTEMPTS) {
      challenges.delete(username);
      throw new BadRequestException('تعداد تلاش بیش از حد بود؛ دوباره کد بگیرید');
    }
    if (!safeEqual(row.hash, hashResetCode(username, code))) throw new BadRequestException('کد پیامک اشتباه است');

    const user = await this.db.user.findUnique({ where: { username } });
    if (!user || !user.active) throw new BadRequestException('حساب پیدا نشد');
    await this.db.user.update({ where: { id: user.id }, data: { password: await bcrypt.hash(password, 10) } });
    forgetUser(user.id);
    challenges.delete(username);
    await this.db.auditLog.create({
      data: { userId: user.id, userName: user.name, action: 'password.reset', target: 'auth', detail: { ip } as any },
    }).catch(() => {});
    return { ok: true, message: 'رمز عبور عوض شد؛ اکنون وارد شوید.' };
  }
}

function clientIp(req: Request) {
  const xff = String(req.headers['x-forwarded-for'] || '');
  return xff.split(',')[0].trim() || (req.socket.remoteAddress || '').replace('::ffff:', '');
}

@Controller('auth')
export class PasswordResetController {
  constructor(private resets: PasswordResetService) {}

  @Public()
  @Post('forgot')
  async forgot(@Body() b: { username?: string; captchaId?: string; captcha?: string }, @Req() req: Request) {
    const ip = clientIp(req);
    const xff = String(req.headers['x-forwarded-for'] || '');
    const internal = !xff && ['127.0.0.1', '::1'].includes(ip);
    if (!internal) consumeCaptcha(String(b.captchaId || ''), String(b.captcha || ''));
    return this.resets.request(String(b.username || ''), ip);
  }

  @Public()
  @Post('reset')
  async reset(@Body() b: { username?: string; code?: string; password?: string }, @Req() req: Request) {
    return this.resets.confirm(String(b.username || ''), String(b.code || ''), String(b.password || ''), clientIp(req));
  }
}
