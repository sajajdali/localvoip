// Subscription SMS to each tenant's main admin, through the platform's SHSMS key, as SHSMS templates (like every
// other SMS here; the text lives in SHSMS, the platform admin sets the template name and params):
//   r30 · r14 · r3   — 30 / 14 / 3 days or less left
//   day              — the subscription ends today
//   expired          — once, the day after it ended
//   paid             — a payment went through (sent from payments.ts)
// Each goes at most once per cycle. The cycle is the expiresAt it was about: any renewal (the platform admin's,
// a payment, a free renewal) moves expiresAt, so the old cycle's reminders can never go out for the new one.
// Only the stage the tenant is in now is sent (a tenant 2 days from its end gets «3 days», not also 30 and 14).
// Days are Tehran calendar days; reminders go out between 9:00 and 20:00 Tehran time.
import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Logger, OnModuleInit, Post, Put } from '@nestjs/common';
import { CurrentUser, isSuperAdmin, Me, Roles } from './auth';
import { normalizeIranMobile } from './password-reset';
import { PrismaService } from './prisma.service';
import { readSetting, writeSetting } from './tenant-settings';
import { cleanPlanPeriod, planDays, planLabel } from './tenant-scope';

export const SUB_SMS_KEY = 'subscriptionSms';
const SHSMS = 'https://shsms.ir/api/v1';
export type SubKind = 'r30' | 'r14' | 'r3' | 'day' | 'expired' | 'paid';
export const SUB_KINDS: { id: SubKind; title: string; hint: string }[] = [
  { id: 'r30', title: 'یک ماه مانده', hint: '۳۰ روز یا کمتر تا پایان اشتراک' },
  { id: 'r14', title: 'دو هفته مانده', hint: '۱۴ روز یا کمتر تا پایان اشتراک' },
  { id: 'r3', title: 'سه روز مانده', hint: '۳ روز یا کمتر تا پایان اشتراک' },
  { id: 'day', title: 'روز پایان', hint: 'روزی که اشتراک تمام می‌شود' },
  { id: 'expired', title: 'بعد از پایان', hint: 'یک بار، روز بعد از پایان اشتراک' },
  { id: 'paid', title: 'پرداخت موفق', hint: 'بعد از هر پرداخت موفق (تمدید یا خرید فضا)' },
];
export const SUB_VARS: Record<string, string> = {
  tenant: 'نام مرکز', name: 'نام مدیر', days: 'روزهای مانده', date: 'تاریخ پایان اشتراک', plan: 'مدت اشتراک',
  amount: 'مبلغ (تومان)', ref: 'شماره پیگیری پرداخت', item: 'بابت (تمدید اشتراک / خرید فضا)', link: 'آدرس پنل',
};
const PANEL_URL = 'https://voip.s8n.ir';
const EXPIRED_GRACE_DAYS = 7;
const MAX_ATTEMPTS = 3;
const TEHRAN_MS = 3.5 * 3600e3;

export type SubParam = { kind: 'var' | 'text'; v: string };
export type SubTpl = { on: boolean; template: string; params: SubParam[] };
export type SubCfg = Record<SubKind, SubTpl>;

const DEFAULT_PARAMS: Record<SubKind, SubParam[]> = {
  r30: [{ kind: 'var', v: 'tenant' }, { kind: 'var', v: 'days' }, { kind: 'var', v: 'date' }],
  r14: [{ kind: 'var', v: 'tenant' }, { kind: 'var', v: 'days' }, { kind: 'var', v: 'date' }],
  r3: [{ kind: 'var', v: 'tenant' }, { kind: 'var', v: 'days' }, { kind: 'var', v: 'date' }],
  day: [{ kind: 'var', v: 'tenant' }, { kind: 'var', v: 'date' }],
  expired: [{ kind: 'var', v: 'tenant' }, { kind: 'var', v: 'date' }],
  paid: [{ kind: 'var', v: 'tenant' }, { kind: 'var', v: 'amount' }, { kind: 'var', v: 'ref' }],
};

export function cleanSubCfg(raw: any): SubCfg {
  const out: any = {};
  for (const k of SUB_KINDS.map(x => x.id)) {
    const r = raw?.[k] || {};
    const params: SubParam[] = (Array.isArray(r.params) ? r.params : DEFAULT_PARAMS[k]).slice(0, 10)
      .map((p: any) => (p && p.kind === 'text' ? { kind: 'text' as const, v: String(p.v || '').slice(0, 100) } : { kind: 'var' as const, v: SUB_VARS[p?.v] ? p.v : 'tenant' }));
    const template = String(r.template || '').trim().slice(0, 60);
    out[k] = { on: r.on !== false, template: /^[\w.-]*$/.test(template) ? template : '', params };
  }
  return out;
}

/** Tehran calendar day number (days since epoch) of an instant. */
export const tehranDay = (t: number) => Math.floor((t + TEHRAN_MS) / 86400e3);
export const tehranHour = (t: number) => Math.floor(((t + TEHRAN_MS) % 86400e3) / 3600e3);

/** Which reminder a subscription ending at `expiresAt` is due for at `now`, if any. */
export function stageOf(expiresAt: Date | null | undefined, now: number): { kind: SubKind; days: number } | null {
  if (!expiresAt) return null;
  const end = new Date(expiresAt).getTime();
  if (!Number.isFinite(end)) return null;
  const d = tehranDay(end) - tehranDay(now);
  if (d < 0) return now >= end && -d <= EXPIRED_GRACE_DAYS ? { kind: 'expired', days: d } : null;
  if (d === 0) return { kind: 'day', days: 0 };
  if (d <= 3) return { kind: 'r3', days: d };
  if (d <= 14) return { kind: 'r14', days: d };
  if (d <= 30) return { kind: 'r30', days: d };
  return null;
}

const STAGE_DAYS: Partial<Record<SubKind, number>> = { r30: 30, r14: 14, r3: 3 };
/**
 * A reminder only makes sense when the plan is longer than its window: a monthly tenant would otherwise get
 * «a month left» right after every renewal, a weekly one «two weeks left». So: r30 needs a plan over 30 days, r14 over 14.
 */
export function stageFits(kind: SubKind, planPeriod: string | null | undefined) {
  const w = STAGE_DAYS[kind];
  if (!w) return true;
  let days = 30;
  try { days = planDays(cleanPlanPeriod(planPeriod || '1m')); } catch { /* keep 30 */ }
  return days > w;
}

export function subParams(params: SubParam[], v: Record<string, string>) {
  return params.map(p => (p.kind === 'text' ? p.v : v[p.v] ?? ''));
}
export const faDateLatn = (d: Date | string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('fa-IR-u-nu-latn', { timeZone: 'Asia/Tehran' }) : '';

@Injectable()
export class SubscriptionSmsService implements OnModuleInit {
  private log = new Logger('subscription-sms');
  private running = false;
  constructor(private db: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    setTimeout(() => this.tick().catch(() => null), 90e3);
    setInterval(() => this.tick().catch(() => null), 10 * 60e3).unref();
  }

  async cfg(): Promise<SubCfg> { return cleanSubCfg(await readSetting(this.db, SUB_SMS_KEY, null)); }
  private async token() { return String(((await readSetting(this.db, 'sms', null)) as any)?.token || '').trim(); }

  /** The tenant's main admin (the same one the tenants page shows): an active admin with a mobile, else none. */
  async recipient(tenantId: string) {
    const users = await this.db.user.findMany({ where: { tenantId, active: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const u = users.find(x => x.role === 'admin' && normalizeIranMobile(x.phone)) || users.find(x => normalizeIranMobile(x.phone));
    return u ? { mobile: normalizeIranMobile(u.phone), name: u.name || '' } : null;
  }

  private async send(token: string, mobile: string, tpl: SubTpl, values: Record<string, string>) {
    const u = new URL(SHSMS + '/sendms');
    u.searchParams.set('receptor', mobile);
    u.searchParams.set('template', tpl.template);
    subParams(tpl.params, values).forEach((v, i) => u.searchParams.append(`param[${i}]`, v));
    try {
      const r = await fetch(u, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      const d: any = await r.json().catch(() => null);
      if (r.ok && !(d && d.status === false)) return { ok: true, error: '' };
      return { ok: false, error: `SHSMS ${r.status}${d && d.message ? ': ' + String(d.message).slice(0, 120) : ''}` };
    } catch (e) {
      return { ok: false, error: (e as Error).name === 'TimeoutError' ? 'SHSMS جواب نداد' : 'اتصال به SHSMS برقرار نشد' };
    }
  }

  /**
   * Send one notice at most once per (tenant, kind, cycle). Nothing is recorded when it cannot be sent yet
   * (template not set, no mobile, no key), so it goes once those are fixed, if still due.
   */
  async notify(tenantId: string, kind: SubKind, cycle: string, values: Record<string, string>) {
    const tpl = (await this.cfg())[kind];
    if (!tpl.on || !tpl.template) return { status: 'not-set' as const };
    const prev = await this.db.tenantNotice.findUnique({ where: { tenantId_kind_cycle: { tenantId, kind, cycle } } });
    if (prev && (prev.status === 'sent' || prev.attempts >= MAX_ATTEMPTS)) return { status: 'done' as const };
    const to = await this.recipient(tenantId);
    if (!to) return { status: 'no-mobile' as const };
    const token = await this.token();
    if (!token) return { status: 'no-key' as const };
    // claim before sending: a second runner hits the unique key instead of sending twice
    let rowId: string;
    if (prev) {
      // a failed try is retried (up to MAX_ATTEMPTS); only the runner that flips it from failed sends
      const n = await this.db.tenantNotice.updateMany({ where: { id: prev.id, status: 'failed', attempts: prev.attempts }, data: { status: 'sending', attempts: prev.attempts + 1, phone: to.mobile } });
      if (n.count !== 1) return { status: 'done' as const };
      rowId = prev.id;
    } else {
      try { rowId = (await this.db.tenantNotice.create({ data: { tenantId, kind, cycle, status: 'sending', phone: to.mobile } })).id; }
      catch { return { status: 'done' as const }; }
    }
    const r = await this.send(token, to.mobile, tpl, { name: to.name, link: PANEL_URL, ...values });
    await this.db.tenantNotice.update({ where: { id: rowId }, data: { status: r.ok ? 'sent' : 'failed', error: r.ok ? null : r.error } });
    if (!r.ok) this.log.warn(`${kind} ${tenantId}: ${r.error}`);
    return { status: r.ok ? 'sent' as const : 'failed' as const, error: r.error };
  }

  /** Called once a payment is settled (only by the call that moved it to paid). */
  async paid(p: { id: string; tenantId: string; amount: number; referenceId?: string | null; kind?: string | null }) {
    const t = await this.db.tenant.findUnique({ where: { id: p.tenantId } });
    if (!t) return null;
    return this.notify(t.id, 'paid', 'pay:' + p.id, {
      tenant: t.name, amount: p.amount.toLocaleString('en-US'), ref: p.referenceId || '', item: p.kind === 'storage' ? 'خرید فضا' : 'تمدید اشتراک',
      date: faDateLatn(t.expiresAt), plan: planLabel(t.planPeriod || '1m'), days: '',
    });
  }

  /** What every tenant is due for now (the scheduler sends it; the settings page shows it). */
  async due(now = Date.now()) {
    const tenants = await this.db.tenant.findMany({ where: { active: true, expiresAt: { not: null } } });
    return tenants.map(t => ({ t, stage: stageOf(t.expiresAt, now) })).filter(x => x.stage && stageFits(x.stage.kind, x.t.planPeriod));
  }

  async tick(now = Date.now(), opts: { anyHour?: boolean } = {}) {
    if (this.running) return [];
    const h = tehranHour(now);
    if (!opts.anyHour && (h < 9 || h >= 20)) return [];
    this.running = true;
    const out: { tenant: string; kind: SubKind; status: string }[] = [];
    try {
      for (const { t, stage } of await this.due(now)) {
        const cycle = 'exp:' + new Date(t.expiresAt!).toISOString();
        const r = await this.notify(t.id, stage!.kind, cycle, {
          tenant: t.name, days: String(Math.max(0, stage!.days)), date: faDateLatn(t.expiresAt), plan: planLabel(t.planPeriod || '1m'),
          amount: (t.priceToman || 0).toLocaleString('en-US'), ref: '', item: 'تمدید اشتراک',
        });
        out.push({ tenant: t.name, kind: stage!.kind, status: r.status });
      }
    } finally { this.running = false; }
    return out;
  }
}

@Controller('subscription-sms')
export class SubscriptionSmsController {
  constructor(private svc: SubscriptionSmsService, private db: PrismaService) {}

  private guard(me: Me) { if (!isSuperAdmin(me)) throw new ForbiddenException('فقط مدیر کل'); }

  @Roles('admin')
  @Get()
  async get(@CurrentUser() me: Me) {
    this.guard(me);
    const now = Date.now();
    const [due, log, cfg] = await Promise.all([this.svc.due(now), this.db.tenantNotice.findMany({ orderBy: { createdAt: 'desc' }, take: 30 }), this.svc.cfg()]);
    const names = new Map((await this.db.tenant.findMany({ select: { id: true, name: true } })).map(t => [t.id, t.name]));
    const dueRows = [];
    for (const { t, stage } of due) {
      const cycle = 'exp:' + new Date(t.expiresAt!).toISOString();
      const prev = await this.db.tenantNotice.findUnique({ where: { tenantId_kind_cycle: { tenantId: t.id, kind: stage!.kind, cycle } } });
      const to = await this.svc.recipient(t.id);
      dueRows.push({
        tenant: t.name, kind: stage!.kind, days: stage!.days, expiresAt: t.expiresAt,
        state: prev?.status === 'sent' ? 'sent' : !cfg[stage!.kind].on || !cfg[stage!.kind].template ? 'not-set' : !to ? 'no-mobile' : prev ? 'retry' : 'waiting',
      });
    }
    return {
      ...cfg, kinds: SUB_KINDS, vars: SUB_VARS, due: dueRows,
      log: log.map(r => ({ at: r.createdAt, tenant: names.get(r.tenantId) || r.tenantId, kind: r.kind, status: r.status, attempts: r.attempts, phone: r.phone ? r.phone.slice(0, 4) + '•••' + r.phone.slice(-4) : '', error: r.error })),
    };
  }

  @Roles('admin')
  @Put()
  async save(@Body() b: any, @CurrentUser() me: Me) {
    this.guard(me);
    const next = cleanSubCfg(b);
    for (const k of SUB_KINDS) {
      const raw = String(b?.[k.id]?.template || '').trim();
      if (raw && !next[k.id].template) throw new BadRequestException(`نام الگوی «${k.title}» فقط حروف انگلیسی، عدد، خط تیره و زیرخط باشد`);
    }
    await writeSetting(this.db, SUB_SMS_KEY, next, { ...me, tenantId: null } as Me);
    return next;
  }

  /** Run the check now (any hour) — sends only what is due and not yet sent. */
  @Roles('admin')
  @Post('run')
  async run(@CurrentUser() me: Me) {
    this.guard(me);
    return { results: await this.svc.tick(Date.now(), { anyHour: true }) };
  }
}
