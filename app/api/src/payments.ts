// Real payments through the central Maliart gateway (maliart.ir), for a tenant's two purchases:
//   renew   — the subscription (planPeriod at priceToman), what unlocks the paywall
//   storage — a dealer storage package
// The tenant admin starts it here; we keep a pending TenantPayment (the invoice), Maliart takes the money and sends
// the browser back to /api/pay/callback, and the effect is applied only after we ask Maliart ourselves
// (server-to-server status: order_id, amount, IRT, paid). The browser's query is never proof of payment.
// A tenant with no price (priceToman 0) renews free, without the gateway, once its subscription has ended.
import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, Optional, Post, Put, Query, Req, Res } from '@nestjs/common';
import { randomBytes } from 'crypto';
import type { Request, Response } from 'express';
import { AllowPaywall, CurrentUser, forgetUser, isSuperAdmin, Me, Public, Roles } from './auth';
import { PrismaService } from './prisma.service';
import { readSetting, writeSetting } from './tenant-settings';
import { cleanPlanPeriod, extendExpiry, planLabel, tenantAccess } from './tenant-scope';
import { TenantsService } from './tenants';
import { SubscriptionSmsService } from './subscription-sms';

export const MALIART_KEY = 'maliartPayment';
export interface MaliartCfg { enabled: boolean; baseUrl: string; timeoutSec: number }
type Kind = 'renew' | 'storage';
const KIND_TYPE: Record<Kind, string> = { renew: 'support_renewal', storage: 'storage_addon' };
const KIND_PREFIX: Record<Kind, string> = { renew: 'SUP', storage: 'STO' };
const PAY_TTL_MS = 30 * 60e3;

export function cleanMaliartCfg(raw: any): MaliartCfg {
  const envOn = String(process.env.MALIART_PAYMENT_ENABLED ?? 'true').toLowerCase() !== 'false';
  const base = String(raw?.baseUrl ?? process.env.MALIART_PAYMENT_BASE_URL ?? 'https://maliart.ir').trim().replace(/\/+$/, '');
  const t = Number(raw?.timeoutSec ?? process.env.MALIART_PAYMENT_TIMEOUT_SECONDS ?? 20);
  return {
    enabled: raw && typeof raw.enabled === 'boolean' ? raw.enabled : envOn,
    baseUrl: /^https?:\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(base) ? base : '',
    timeoutSec: Number.isFinite(t) ? Math.min(60, Math.max(5, Math.round(t))) : 20,
  };
}

/** SUP-20261225093000-ABCDEF */
export function invoiceNumber(kind: Kind, now = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  const ts = now.getFullYear() + p(now.getMonth() + 1) + p(now.getDate()) + p(now.getHours()) + p(now.getMinutes()) + p(now.getSeconds());
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const rnd = [...randomBytes(6)].map(b => A[b % 26]).join('');
  return `${KIND_PREFIX[kind]}-${ts}-${rnd}`;
}

/** Whether a renewal may be bought (or taken free) now, and why not. */
export function renewRule(t: { active?: boolean; locked?: boolean; expiresAt?: Date | null; priceToman?: number }, now = Date.now()) {
  const expired = !!(t.expiresAt && new Date(t.expiresAt).getTime() < now);
  const amount = Math.max(0, Math.floor(Number(t.priceToman) || 0));
  if (!t.active) return { allowed: false, free: false, amount, expired, why: 'حساب مستأجر شما غیرفعال است؛ با مدیر سامانه تماس بگیرید' };
  if (t.locked && !expired) return { allowed: false, free: false, amount, expired, why: 'دسترسی شما را مدیر سامانه قفل کرده است؛ با او تماس بگیرید' };
  if (!amount) {
    return expired || !t.expiresAt
      ? { allowed: true, free: true, amount: 0, expired, why: '' }
      : { allowed: false, free: true, amount: 0, expired, why: 'اشتراک شما رایگان است؛ بعد از پایان آن، از همین‌جا بدون پرداخت تمدید می‌شود' };
  }
  return { allowed: true, free: false, amount, expired, why: '' };
}

/** What Maliart's status says about our invoice: paid, or why not. */
export function checkStatus(row: { invoiceNumber: string | null; amount: number; authority: string | null }, d: any):
  { ok: true; reference: string } | { ok: false; status: 'pending' | 'failed' | 'cancelled' | 'expired'; reason: string } {
  if (String(d?.order_id ?? '') !== String(row.invoiceNumber) || Number(d?.amount) !== row.amount || String(d?.currency ?? '').toUpperCase() !== 'IRT'
    || (d?.payment_id != null && row.authority && String(d.payment_id) !== row.authority)) {
    return { ok: false, status: 'failed', reason: 'اطلاعات پرداخت با فاکتور مطابقت ندارد.' };
  }
  const st = String(d?.status || '').toLowerCase();
  if (st !== 'paid') {
    const s = st === 'failed' || st === 'cancelled' || st === 'expired' ? st : 'pending';
    return { ok: false, status: s, reason: s === 'cancelled' ? 'پرداخت لغو شد.' : s === 'expired' ? 'مهلت پرداخت تمام شد.' : s === 'failed' ? 'پرداخت ناموفق بود.' : 'پرداخت هنوز با موفقیت تأیید نشده است.' };
  }
  return { ok: true, reference: String(d?.reference_id || d?.payment_id || row.authority || '') };
}

/** The central gateway's two calls. */
export class MaliartClient {
  constructor(private cfg: MaliartCfg) {}
  private async call(method: 'GET' | 'POST', url: string, body?: any, tries = 1) {
    if (!this.cfg.baseUrl) throw new BadRequestException('تنظیمات اتصال به درگاه پرداخت کامل نیست.');
    let r: globalThis.Response | null = null;
    for (let i = 0; i < tries; i++) {
      try {
        r = await fetch(url, {
          method, headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(this.cfg.timeoutSec * 1000),
        });
        break;
      } catch {
        if (i === tries - 1) throw new BadRequestException('ارتباط با درگاه پرداخت برقرار نشد. دوباره تلاش کنید.');
        await new Promise(res => setTimeout(res, 250));
      }
    }
    const d: any = await r!.json().catch(() => null);
    if (!r!.ok || !d || d.success !== true || !d.data || typeof d.data !== 'object') {
      throw new BadRequestException((d && typeof d.message === 'string' && d.message) || 'پاسخ درگاه پرداخت معتبر یا کامل نیست.');
    }
    return d.data;
  }
  async create(body: any) {
    const d = await this.call('POST', this.cfg.baseUrl + '/payment.php?action=create', body, 3);
    if (!d.payment_id || !d.payment_url) throw new BadRequestException('پاسخ درگاه پرداخت معتبر یا کامل نیست.');
    return { paymentId: String(d.payment_id), paymentUrl: String(d.payment_url), status: String(d.status || 'pending'), redirectForm: d.redirect_form || null };
  }
  status(paymentId: string) {
    return this.call('GET', this.cfg.baseUrl + '/payment.php?action=status&payment_id=' + encodeURIComponent(paymentId));
  }
}

const faMoney = (n: number) => n.toLocaleString('en-US').replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[+d]) + ' تومان';

@Injectable()
export class PaymentsService {
  private log = new Logger('payments');
  constructor(readonly db: PrismaService, private tenants: TenantsService, @Optional() private sms?: SubscriptionSmsService) {}

  async cfg(): Promise<MaliartCfg> { return cleanMaliartCfg(await readSetting(this.db, MALIART_KEY, null)); }
  client(cfg: MaliartCfg) { return new MaliartClient(cfg); }

  async options(tenantId: string) {
    const t = await this.db.tenant.findUnique({ where: { id: tenantId } });
    if (!t) throw new BadRequestException('مستأجر پیدا نشد');
    const cfg = await this.cfg();
    const rule = renewRule(t);
    const pending = await this.db.tenantPayment.count({ where: { tenantId, status: 'pending', createdAt: { gt: new Date(Date.now() - PAY_TTL_MS) } } });
    return {
      gateway: { enabled: cfg.enabled && !!cfg.baseUrl, name: 'درگاه مستقیم' },
      renew: { ...rule, period: t.planPeriod || '1m', periodLabel: planLabel(t.planPeriod || '1m'), expiresAt: t.expiresAt, nextExpiresAt: extendExpiry(t.expiresAt, cleanPlanPeriod(t.planPeriod || '1m')) },
      pending,
    };
  }

  /** The tenant admin starts a payment: a free renewal is applied at once, anything else goes to Maliart. */
  async start(me: Me, b: { kind?: string; packageId?: string }, origin: string) {
    if (!me.tenantId) throw new ForbiddenException('فقط مدیر مستأجر می‌تواند پرداخت کند');
    if (me.role !== 'admin') throw new ForbiddenException('فقط مدیر مستأجر می‌تواند پرداخت کند');
    const kind: Kind = b.kind === 'storage' ? 'storage' : 'renew';
    const t = await this.db.tenant.findUnique({ where: { id: me.tenantId } });
    if (!t) throw new BadRequestException('مستأجر پیدا نشد');

    let amount = 0, period = '', title = '', meta: any = {};
    if (kind === 'renew') {
      const rule = renewRule(t);
      if (!rule.allowed) throw new BadRequestException(rule.why);
      period = cleanPlanPeriod(t.planPeriod || '1m');
      amount = rule.amount;
      title = `تمدید اشتراک ${t.name} - ${planLabel(period)}`;
      meta = { planPeriod: period };
    } else {
      if (!t.active) throw new BadRequestException('حساب مستأجر شما غیرفعال است؛ با مدیر سامانه تماس بگیرید');
      const pkg = (await this.tenants.storagePackages({ activeOnly: true })).find(p => p.id === String(b.packageId || ''));
      if (!pkg) throw new BadRequestException('بسته فضای انتخاب‌شده پیدا نشد یا غیرفعال است');
      amount = Math.max(0, Math.floor(pkg.priceToman || 0));
      period = `storage:${pkg.id}`;
      title = `خرید فضای ${t.name} - ${pkg.title || pkg.gb + ' گیگابایت'}`;
      meta = { gb: pkg.gb, packageId: pkg.id, packageTitle: pkg.title || `${pkg.gb} گیگابایت` };
    }

    if (!amount) {
      // no price set: nothing to pay, so no gateway
      const row = await this.db.tenantPayment.create({ data: {
        tenantId: t.id, amount: 0, period, kind, status: 'pending', gateway: 'free', success: false, simulated: false,
        invoiceNumber: invoiceNumber(kind), note: title + ' (رایگان)', byUserId: me.id, byName: me.name, meta,
      } });
      const done = await this.markPaid(row.id, '');
      return { mode: 'free', ok: true, message: done.message, payment: this.view(done.row) };
    }

    const cfg = await this.cfg();
    if (!cfg.enabled) throw new BadRequestException('پرداخت آنلاین در حال حاضر فعال نیست؛ با مدیر سامانه تماس بگیرید');
    const user = await this.db.user.findUnique({ where: { id: me.id } });
    const inv = invoiceNumber(kind);
    const row = await this.db.tenantPayment.create({ data: {
      tenantId: t.id, amount, period, kind, status: 'pending', gateway: 'maliart', success: false, simulated: false,
      invoiceNumber: inv, note: title, byUserId: me.id, byName: me.name, meta: { ...meta, expiresAt: new Date(Date.now() + PAY_TTL_MS).toISOString() },
    } });
    try {
      const r = await this.client(cfg).create({
        order_id: inv, amount, currency: 'IRT', type: KIND_TYPE[kind], description: title,
        return_url: `${origin}/api/pay/callback?payment=${row.id}`,
        customer: { name: user?.name || me.name || '', mobile: user?.phone || '' },
        metadata: { tenant_id: t.id, local_payment_id: row.id, invoice_number: inv, payment_type: KIND_TYPE[kind] },
      });
      const saved = await this.db.tenantPayment.update({ where: { id: row.id }, data: { authority: r.paymentId, meta: { ...meta, ...(row.meta as any), maliartStatus: r.status } } });
      return { mode: 'gateway', paymentUrl: r.paymentUrl, redirectForm: r.redirectForm, payment: this.view(saved) };
    } catch (e) {
      const reason = (e as Error).message || 'درخواست پرداخت ساخته نشد';
      await this.db.tenantPayment.update({ where: { id: row.id }, data: { status: 'failed', failureReason: reason } });
      throw e instanceof BadRequestException ? e : new BadRequestException(reason);
    }
  }

  /** Ask Maliart about a pending invoice and settle it. Idempotent. */
  async verify(id: string) {
    const row = await this.db.tenantPayment.findUnique({ where: { id } });
    if (!row) return null;
    if (row.status === 'paid' || row.status === 'free' || row.gateway !== 'maliart' || !row.authority) return { row, ok: row.status === 'paid' || row.status === 'free', message: row.failureReason || '' };
    const d = await this.client(await this.cfg()).status(row.authority);
    const c: any = checkStatus(row, d);
    if (!c.ok) {
      const saved = await this.db.tenantPayment.update({ where: { id }, data: { status: c.status, failureReason: c.reason, meta: { ...(row.meta as any), maliartStatus: String(d?.status || '') } } });
      return { row: saved, ok: false, message: c.reason };
    }
    return this.markPaid(id, c.reference);
  }

  /** Apply the purchase once: only the call that moves the row to paid applies it. */
  async markPaid(id: string, reference: string) {
    return this.db.$transaction(async tx => {
      const row = await tx.tenantPayment.findUnique({ where: { id } });
      if (!row) throw new BadRequestException('پرداخت پیدا نشد');
      const finalStatus = row.gateway === 'free' ? 'free' : 'paid';
      const n = await tx.tenantPayment.updateMany({
        where: { id, status: { notIn: ['paid', 'free'] } },
        data: { status: finalStatus, success: true, referenceId: reference || null, paidAt: new Date(), failureReason: null },
      });
      const t = await tx.tenant.findUnique({ where: { id: row.tenantId } });
      if (!t) throw new BadRequestException('مستأجر پیدا نشد');
      const meta: any = row.meta || {};
      let message = '';
      if (row.kind === 'storage') {
        const gb = Math.max(0, Math.floor(Number(meta.gb) || 0));
        if (n.count === 1) {
          const next = ((t as any).storageQuotaMb ?? 2048) + gb * 1024;
          await tx.tenant.update({ where: { id: t.id }, data: { storageQuotaMb: next } as any });
          await tx.tenantPayment.update({ where: { id }, data: { meta: { ...meta, quotaAfterMb: next } } });
        }
        message = `بسته «${meta.packageTitle || gb + ' گیگابایت'}» خریداری شد؛ ${gb} گیگابایت به فضای شما اضافه شد`;
      } else {
        const period = cleanPlanPeriod(meta.planPeriod || row.period || t.planPeriod || '1m');
        let exp = t.expiresAt;
        if (n.count === 1) {
          exp = extendExpiry(t.expiresAt, period);
          await tx.tenant.update({ where: { id: t.id }, data: { expiresAt: exp, locked: false } });
          await tx.tenantPayment.update({ where: { id }, data: { meta: { ...meta, previousExpiresAt: t.expiresAt, newExpiresAt: exp } } });
        }
        const until = exp ? new Date(exp).toLocaleDateString('fa-IR') : '';
        message = row.gateway === 'free'
          ? `اشتراک شما رایگان به مدت ${planLabel(period)} تمدید شد${until ? ' (تا ' + until + ')' : ''}`
          : `پرداخت شما با شماره پیگیری ${reference || '—'} انجام شد. اشتراک شما به مدت ${planLabel(period)} تمدید شد${until ? ' (تا ' + until + ')' : ''}.`;
      }
      if (n.count === 1) {
        await tx.auditLog.create({ data: { userId: row.byUserId, userName: row.byName, action: 'payment.' + finalStatus, target: t.slug, detail: { id, kind: row.kind, amount: row.amount, invoice: row.invoiceNumber, reference } as any } });
      }
      const fresh = await tx.tenantPayment.findUnique({ where: { id } });
      return { row: fresh!, ok: true, message, applied: n.count === 1 };
    }).then(async r => {
      // «پرداخت موفق» SMS: real payments only (not free renewals), and only by the call that applied it
      if (r.applied && r.row.gateway === 'maliart' && this.sms) {
        await this.sms.paid({ id: r.row.id, tenantId: r.row.tenantId, amount: r.row.amount, referenceId: r.row.referenceId, kind: r.row.kind })
          .catch(e => this.log.warn(`paid sms ${r.row.id}: ${(e as Error).message}`));
      }
      return r;
    }).finally(() => forgetUser());
  }

  /** Browser back from Maliart: settle, then send it to the panel with the outcome. */
  async callback(q: { payment?: string; Authority?: string }) {
    const row = q.payment
      ? await this.db.tenantPayment.findUnique({ where: { id: String(q.payment) } })
      : q.Authority ? await this.db.tenantPayment.findFirst({ where: { authority: String(q.Authority), gateway: 'maliart' } }) : null;
    if (!row) return null;
    let r: { row: any; ok: boolean; message: string } | null;
    try { r = await this.verify(row.id); } catch (e) { r = { row, ok: false, message: (e as Error).message || 'پرداخت تأیید نشد' }; this.log.warn(`verify ${row.id}: ${r.message}`); }
    const p = r!.row;
    const qs = new URLSearchParams({
      pay: r!.ok ? 'success' : p.status === 'cancelled' ? 'cancelled' : p.status === 'pending' ? 'pending' : 'failed',
      kind: p.kind || 'renew', inv: p.invoiceNumber || '', amount: String(p.amount || 0), ref: p.referenceId || '',
      msg: r!.ok ? (await this.successText(p)) : r!.message,
    });
    return '/?' + qs.toString();
  }

  private async successText(p: any) {
    const meta: any = p.meta || {};
    if (p.kind === 'storage') return `بسته «${meta.packageTitle || ''}» خریداری شد و ${meta.gb || ''} گیگابایت به فضای شما اضافه شد.`;
    const until = meta.newExpiresAt ? new Date(meta.newExpiresAt).toLocaleDateString('fa-IR') : '';
    return `پرداخت ${faMoney(p.amount)} با شماره پیگیری ${p.referenceId || '—'} انجام شد. اشتراک شما${until ? ' تا ' + until : ''} تمدید شد.`;
  }

  /** Invoices left pending (the browser never came back): ask Maliart again, at most a few at a time. */
  async reconcile(tenantId: string) {
    const rows = await this.db.tenantPayment.findMany({
      where: { tenantId, status: 'pending', gateway: 'maliart', authority: { not: null }, createdAt: { gt: new Date(Date.now() - 2 * 86400e3) } },
      orderBy: { createdAt: 'desc' }, take: 3,
    });
    for (const r of rows) await this.verify(r.id).catch(e => this.log.warn(`reconcile ${r.id}: ${(e as Error).message}`));
  }

  async history(tenantId: string) {
    const rows = await this.db.tenantPayment.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 20 });
    return rows.map(r => this.view(r));
  }

  view(r: any) {
    const status = r.status || (r.success ? 'paid' : 'failed');
    return {
      id: r.id, at: r.createdAt, kind: r.kind || (String(r.period).startsWith('storage') ? 'storage' : 'renew'), status,
      gateway: r.gateway || (r.simulated ? 'simulator' : ''), invoiceNumber: r.invoiceNumber, amount: r.amount,
      referenceId: r.referenceId, paidAt: r.paidAt, note: r.note, failureReason: r.failureReason,
    };
  }
}

/** Where the browser that started the payment came from, for Maliart's return_url. */
export function originOf(req: Request) {
  const o = String(req.headers.origin || '');
  if (/^https?:\/\/[\w.-]+(:\d+)?$/.test(o)) return o;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http')).split(',')[0].trim();
  if (!/^[\w.-]+(:\d+)?$/.test(host)) throw new BadRequestException('آدرس بازگشت پرداخت مشخص نیست');
  return `${proto === 'http' ? 'http' : 'https'}://${host}`;
}

@Controller()
export class PaymentsController {
  constructor(private pay: PaymentsService) {}

  @AllowPaywall()
  @Get('tenants/me/pay/options')
  async options(@CurrentUser() me: Me) {
    if (!me.tenantId) throw new ForbiddenException('فقط کاربران مستأجر');
    await this.pay.reconcile(me.tenantId).catch(() => null);
    return { ...(await this.pay.options(me.tenantId)), payments: await this.pay.history(me.tenantId), canPay: me.role === 'admin' };
  }

  @AllowPaywall()
  @Post('tenants/me/pay')
  start(@Body() b: { kind?: string; packageId?: string }, @CurrentUser() me: Me, @Req() req: Request) {
    return this.pay.start(me, b || {}, originOf(req));
  }

  @Public()
  @Get('pay/callback')
  async callback(@Query() q: any, @Res() res: Response) {
    const to = await this.pay.callback(q || {});
    if (!to) { res.status(404).type('text/plain; charset=utf-8').send('پرداخت پیدا نشد'); return; }
    res.redirect(302, to);
  }

  @Roles('admin')
  @Get('pay/settings')
  async settings(@CurrentUser() me: Me) {
    if (!isSuperAdmin(me)) throw new ForbiddenException('فقط مدیر کل');
    return this.pay.cfg();
  }

  @Roles('admin')
  @Put('pay/settings')
  async saveSettings(@Body() b: any, @CurrentUser() me: Me) {
    if (!isSuperAdmin(me)) throw new ForbiddenException('فقط مدیر کل');
    const next = cleanMaliartCfg({ enabled: !!b?.enabled, baseUrl: b?.baseUrl ?? 'https://maliart.ir', timeoutSec: b?.timeoutSec });
    if (next.enabled && !next.baseUrl) throw new BadRequestException('آدرس درگاه معتبر نیست');
    await writeSetting(this.pay.db, MALIART_KEY, next, { ...me, tenantId: null } as Me);
    return next;
  }
}
