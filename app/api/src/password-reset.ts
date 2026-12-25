/**
 * Forgot-password, in three steps:
 *   1. the mobile number (and the captcha) → a 6-digit code is texted to it, if an active account has that number;
 *   2. the code → a short-lived reset ticket and the accounts on that number;
 *   3. the ticket + one of those accounts + the new password.
 * The SMS goes through the platform's SHSMS key (`sms.token`) as an SHSMS template (its text lives in SHSMS),
 * like every other SMS template: the platform admin sets the template name and what goes in each param.
 * Never logs the code or the API key; answers never tell whether a number has an account.
 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, Post, Put, Req } from '@nestjs/common';
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import type { Request } from 'express';
import * as bcrypt from 'bcryptjs';
import { env } from './env';
import { PrismaService } from './prisma.service';
import { consumeCaptcha, CurrentUser, forgetUser, isSuperAdmin, Me, Public } from './auth';
import { readSetting, writeSetting } from './tenant-settings';

const SHSMS = 'https://shsms.ir/api/v1';
const CODE_TTL_MS = 5 * 60e3;
const TICKET_TTL_MS = 10 * 60e3;
const RESEND_MS = 60e3;
const MAX_ATTEMPTS = 5;

/** What the platform admin sets for the code SMS: an SHSMS template and its params, like the call SMS templates. */
export type ResetParam = { kind: 'var' | 'text'; v: string };
export interface ResetSms { template: string; params: ResetParam[] }
export const RESET_SMS_KEY = 'passwordResetSms';
export const RESET_SMS_VARS: Record<string, string> = { code: 'کد تأیید ۶ رقمی', minutes: 'مدت اعتبار کد (دقیقه)', name: 'نام کاربر', username: 'نام کاربری' };
export const RESET_SMS_DEFAULT: ResetSms = { template: '', params: [{ kind: 'var', v: 'code' }] };

/** The template's param values, in order. */
export function resetParams(params: ResetParam[], v: { code: string; minutes: number; name?: string; username?: string }): string[] {
  const val: Record<string, string> = { code: v.code, minutes: String(v.minutes), name: v.name || '', username: v.username || '' };
  return params.map(p => (p.kind === 'text' ? p.v : val[p.v] ?? ''));
}

export function cleanResetSms(raw: any): ResetSms {
  const template = String(raw?.template || '').trim().slice(0, 60);
  const params: ResetParam[] = (Array.isArray(raw?.params) ? raw.params : RESET_SMS_DEFAULT.params).slice(0, 10)
    .map((p: any) => (p && p.kind === 'text' ? { kind: 'text' as const, v: String(p.v || '').slice(0, 100) } : { kind: 'var' as const, v: RESET_SMS_VARS[p?.v] ? p.v : 'code' }));
  return { template, params: params.length ? params : RESET_SMS_DEFAULT.params };
}

type Challenge = { hash: string; exp: number; attempts: number; sentAt: number };
type Ticket = { mobile: string; userIds: string[]; exp: number };

const challenges = new Map<string, Challenge>();
const tickets = new Map<string, Ticket>();
const ipHits = new Map<string, { n: number; first: number }>();

export function normalizeIranMobile(raw: unknown): string {
  let d = String(raw || '').replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/\D/g, '');
  if (d.startsWith('0098')) d = d.slice(4);
  if (d.startsWith('98') && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith('9')) d = '0' + d;
  return /^09\d{9}$/.test(d) ? d : '';
}

export function hashResetCode(mobile: string, code: string): string {
  return createHash('sha256').update(env.jwtSecret + '|reset|' + mobile + '|' + code).digest('hex');
}

export function maskMobile(m: string) { return m.slice(0, 4) + '•••' + m.slice(-4); }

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
    for (const [k, v] of tickets) if (v.exp < now) tickets.delete(k);
    for (const [k, v] of ipHits) if (now - v.first > 600e3) ipHits.delete(k);
  }

  private hitIp(ip: string) {
    const now = Date.now();
    const cur = ipHits.get(ip);
    const row = !cur || now - cur.first > 600e3 ? { n: 0, first: now } : cur;
    row.n++;
    ipHits.set(ip, row);
    if (row.n > 10) throw new BadRequestException('تعداد درخواست‌ها زیاد است؛ چند دقیقه بعد دوباره تلاش کنید');
  }

  private async platformToken(): Promise<string> {
    const sms = await readSetting(this.db, 'sms', null);
    return String((sms as any)?.token || '').trim();
  }

  async smsSettings(): Promise<ResetSms> {
    return cleanResetSms(await readSetting(this.db, RESET_SMS_KEY, null));
  }

  async saveSmsSettings(b: any, me: Me) {
    const next = cleanResetSms(b);
    if (!next.template) throw new BadRequestException('نام الگوی SHSMS را وارد کنید (متن پیامک در SHSMS تعریف می‌شود)');
    if (!/^[\w.-]+$/.test(next.template)) throw new BadRequestException('نام الگو فقط حروف انگلیسی، عدد، خط تیره و زیرخط باشد');
    if (!next.params.some(p => p.kind === 'var' && p.v === 'code')) throw new BadRequestException('یکی از پارامترها باید «کد تأیید ۶ رقمی» باشد');
    await writeSetting(this.db, RESET_SMS_KEY, next, { ...me, tenantId: null } as Me);
    await this.db.auditLog.create({ data: { userId: me.id, userName: me.name, action: 'password.reset.template', target: 'auth', detail: next as any } }).catch(() => {});
    return { ...next, vars: RESET_SMS_VARS };
  }

  /** Active accounts whose stored mobile is this number. */
  private async accountsFor(mobile: string) {
    const users = await this.db.user.findMany({ where: { active: true, phone: { not: null } }, select: { id: true, username: true, name: true, phone: true, tenantId: true } });
    return users.filter(u => normalizeIranMobile(u.phone) === mobile);
  }

  private async sendSms(cfg: ResetSms, token: string, mobile: string, code: string, user: { name: string; username: string }) {
    const minutes = Math.round(CODE_TTL_MS / 60e3);
    // the SHSMS template (its text is defined in SHSMS), the same way the call SMS templates are sent
    const u = new URL(SHSMS + '/sendms');
    u.searchParams.set('receptor', mobile);
    u.searchParams.set('template', cfg.template);
    resetParams(cfg.params, { code, minutes, name: user.name, username: user.username }).forEach((v, i) => u.searchParams.append(`param[${i}]`, v));
    const r = await fetch(u, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    const d: any = await r.json().catch(() => null);
    const ok = r.status === 202 || (r.ok && !(d && d.status === false));
    return { ok, httpCode: r.status, error: ok ? '' : (d && (d.message || d.error) ? String(d.message || d.error).slice(0, 160) : 'HTTP ' + r.status) };
  }

  /** Step 1: text a code to the number. The answer is the same whether or not the number has an account. */
  async request(mobileRaw: string, ip: string) {
    this.prune();
    this.hitIp(ip || 'unknown');
    const mobile = normalizeIranMobile(mobileRaw);
    if (!mobile) throw new BadRequestException('شماره موبایل را درست وارد کنید (مثل ۰۹۱۲۱۲۳۴۵۶۷)');
    const generic = { ok: true, mobile: maskMobile(mobile), ttl: CODE_TTL_MS / 1000, resend: RESEND_MS / 1000, message: 'اگر حسابی با این شماره ثبت شده باشد، کد ۶ رقمی برایش پیامک شد.' };

    const prev = challenges.get(mobile);
    if (prev && Date.now() - prev.sentAt < RESEND_MS) {
      const left = Math.ceil((RESEND_MS - (Date.now() - prev.sentAt)) / 1000);
      throw new BadRequestException(`کد قبلی تازه فرستاده شده؛ ${left} ثانیه دیگر دوباره درخواست کنید`);
    }
    const users = await this.accountsFor(mobile);
    if (!users.length) {
      // same answer and a little delay, so the page does not tell which numbers have accounts
      await new Promise(r => setTimeout(r, 400 + Math.random() * 400));
      return generic;
    }
    const token = await this.platformToken();
    const cfg = await this.smsSettings();
    if (!token || !cfg.template) throw new BadRequestException('پیامک فراموشی کلمه عبور هنوز راه‌اندازی نشده؛ با مدیر سامانه تماس بگیرید');

    const code = String(randomInt(100000, 1000000));
    let sent = { ok: false, httpCode: 0, error: '' };
    try {
      sent = await this.sendSms(cfg, token, mobile, code, users.length === 1 ? users[0] : { name: '', username: '' });
    } catch (e) {
      sent.error = (e as Error).name === 'TimeoutError' ? 'timeout' : 'network';
    }
    for (const u of users) {
      await this.db.auditLog.create({
        data: { userId: u.id, userName: u.name, action: sent.ok ? 'password.reset.sms' : 'password.reset.smsfail', target: 'auth', detail: { ip, phoneTail: mobile.slice(-4), httpCode: sent.httpCode, error: sent.ok ? undefined : sent.error } as any },
      }).catch(() => {});
    }
    if (!sent.ok) {
      this.log.warn('SHSMS reset SMS failed http=' + sent.httpCode);
      throw new BadRequestException('ارسال پیامک انجام نشد؛ چند دقیقه بعد دوباره تلاش کنید');
    }
    challenges.set(mobile, { hash: hashResetCode(mobile, code), exp: Date.now() + CODE_TTL_MS, attempts: 0, sentAt: Date.now() });
    return generic;
  }

  /** Step 2: the code → a ticket for step 3 and the accounts on this number. */
  async verify(mobileRaw: string, codeRaw: string, ip: string) {
    this.prune();
    this.hitIp(ip || 'unknown');
    const mobile = normalizeIranMobile(mobileRaw);
    const code = latinDigits(codeRaw);
    if (!/^\d{6}$/.test(code)) throw new BadRequestException('کد پیامک ۶ رقم است');
    const row = mobile ? challenges.get(mobile) : undefined;
    if (!row || row.exp < Date.now()) throw new BadRequestException('کد منقضی شده یا درخواست نشده؛ دوباره کد بگیرید');
    row.attempts++;
    if (row.attempts > MAX_ATTEMPTS) {
      challenges.delete(mobile);
      throw new BadRequestException('چند بار کد اشتباه وارد شد؛ دوباره کد بگیرید');
    }
    if (!safeEqual(row.hash, hashResetCode(mobile, code))) {
      const left = MAX_ATTEMPTS - row.attempts;
      throw new BadRequestException(left > 0 ? `کد اشتباه است؛ ${left} بار دیگر می‌توانید امتحان کنید` : 'کد اشتباه است؛ دوباره کد بگیرید');
    }
    challenges.delete(mobile);
    const users = await this.accountsFor(mobile);
    if (!users.length) throw new BadRequestException('حسابی با این شماره پیدا نشد');
    const tenantIds = [...new Set(users.map(u => u.tenantId).filter(Boolean))] as string[];
    const tenants = tenantIds.length ? await this.db.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true } }) : [];
    const tn = new Map(tenants.map(t => [t.id, t.name]));
    const ticket = randomBytes(24).toString('hex');
    tickets.set(ticket, { mobile, userIds: users.map(u => u.id), exp: Date.now() + TICKET_TTL_MS });
    return {
      ok: true, ticket,
      accounts: users.map(u => ({ id: u.id, username: u.username, name: u.name, tenant: u.tenantId ? tn.get(u.tenantId) || '' : 'مدیریت سامانه' })),
    };
  }

  /** Step 3: the new password for one of the ticket's accounts. */
  async confirm(ticketRaw: string, userId: string, passwordRaw: string, ip: string) {
    this.prune();
    this.hitIp(ip || 'unknown');
    const t = tickets.get(String(ticketRaw || ''));
    if (!t || t.exp < Date.now()) throw new BadRequestException('زمان تغییر رمز تمام شد؛ از اول شروع کنید');
    const id = String(userId || '') || (t.userIds.length === 1 ? t.userIds[0] : '');
    if (!t.userIds.includes(id)) throw new BadRequestException('حساب را انتخاب کنید');
    const password = String(passwordRaw || '');
    if (password.length < 6) throw new BadRequestException('رمز عبور حداقل ۶ کاراکتر باشد');
    if (password.length > 128) throw new BadRequestException('رمز عبور خیلی بلند است');
    const user = await this.db.user.findUnique({ where: { id } });
    if (!user || !user.active) throw new BadRequestException('حساب پیدا نشد');
    await this.db.user.update({ where: { id: user.id }, data: { password: await bcrypt.hash(password, 10) } });
    forgetUser(user.id);
    tickets.delete(String(ticketRaw));
    await this.db.auditLog.create({ data: { userId: user.id, userName: user.name, action: 'password.reset', target: 'auth', detail: { ip } as any } }).catch(() => {});
    return { ok: true, username: user.username, message: 'رمز عبور عوض شد؛ حالا با رمز جدید وارد شوید.' };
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
  async forgot(@Body() b: { mobile?: string; captchaId?: string; captcha?: string }, @Req() req: Request) {
    const ip = clientIp(req);
    const xff = String(req.headers['x-forwarded-for'] || '');
    const internal = !xff && ['127.0.0.1', '::1'].includes(ip);
    if (!internal) consumeCaptcha(String(b.captchaId || ''), String(b.captcha || ''));
    return this.resets.request(String(b.mobile || ''), ip);
  }

  @Public()
  @Post('forgot/verify')
  verify(@Body() b: { mobile?: string; code?: string }, @Req() req: Request) {
    return this.resets.verify(String(b.mobile || ''), String(b.code || ''), clientIp(req));
  }

  @Public()
  @Post('reset')
  reset(@Body() b: { ticket?: string; userId?: string; password?: string }, @Req() req: Request) {
    return this.resets.confirm(String(b.ticket || ''), String(b.userId || ''), String(b.password || ''), clientIp(req));
  }

  /** The platform admin's text (or SHSMS template) for the code SMS. */
  @Get('reset-sms')
  async getSms(@CurrentUser() me: Me) {
    if (!isSuperAdmin(me)) throw new ForbiddenException();
    return { ...(await this.resets.smsSettings()), vars: RESET_SMS_VARS };
  }

  @Put('reset-sms')
  saveSms(@Body() b: any, @CurrentUser() me: Me) {
    if (!isSuperAdmin(me)) throw new ForbiddenException();
    return this.resets.saveSmsSettings(b, me);
  }
}
