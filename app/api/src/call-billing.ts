/**
 * Call billing through SHSMS (shsms.ir): outbound calls and calls diverted to an outside number
 * are charged per started minute to the SHSMS account that owns the number shown to the other
 * side (a 31985xxx number activated from SHSMS). Rates live in SHSMS (admin → call numbers).
 *
 *   dialplan, before every outside leg  → POST /hooks/billauth  → "ok" | "block"
 *   dialplan, when that leg hangs up     → POST /hooks/billend   (answered seconds)
 *   this service                         → SHSMS /api/v1/voip/calls/{authorize,charge,balances}
 *
 * A negative SHSMS wallet refuses new outbound and diverted calls; calls into the centre that reach
 * an extension are never refused. When SHSMS cannot be reached the call goes ahead and its charge
 * is retried later (a call is never dropped because billing is down).
 */
import { Controller, ForbiddenException, Get, Injectable, Logger, OnModuleInit, Post, Body, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser, Me, Public } from './auth';
import { env } from './env';
import { PrismaService } from './prisma.service';

export const SHSMS_PREFIX = '31985';
export const LOW_BALANCE_DEFAULT = 50_000;
const EMERGENCY = ['110', '112', '115', '125'];

export type DestType = 'tehran' | 'mobile' | 'other' | 'international' | 'emergency';

/** Domestic 0-form digits: +98 / 0098 / 98xxxxxxxxxx → 0…; Persian digits allowed. */
export function normalizeDest(raw: unknown): string {
  const s = String(raw ?? '').trim().replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  const plus = s.startsWith('+');
  const d = s.replace(/\D+/g, '');
  if (!d) return '';
  if (plus) return d.startsWith('98') ? '0' + d.slice(2) : '00' + d;
  if (d.startsWith('0098')) return '0' + d.slice(4);
  if (d.startsWith('98') && d.length === 12) return '0' + d.slice(2);
  return d;
}

/** Same rules as SHSMS CallTariff::classify (SHSMS prices the call; this only refuses international). */
export function destType(raw: unknown): DestType {
  const d = normalizeDest(raw);
  if (EMERGENCY.includes(d)) return 'emergency';
  if (d.startsWith('00')) return 'international';
  if (/^09\d{9}$/.test(d)) return 'mobile';
  if (/^[1-9]\d{7}$/.test(d) || /^021[1-9]\d{7}$/.test(d)) return 'tehran';
  return 'other';
}

export const DEST_LABEL: Record<string, string> = { tehran: 'ثابت تهران', mobile: 'موبایل', other: 'سایر مقصدها', international: 'بین‌المللی', emergency: 'اورژانسی' };

/** The 8-digit SHSMS number behind a DID, or '' when the DID is not an SHSMS number. */
export function shsmsNumber(did: unknown): string {
  let d = String(did ?? '').replace(/\D+/g, '');
  if (d.length > 8) d = d.slice(-8);
  return d.length === 8 && d.startsWith(SHSMS_PREFIX) ? d : '';
}

export const faNum = (n: number) => Math.round(n).toLocaleString('fa-IR');

/** Why a leg was refused, as the panel shows it. */
export function blockReason(kind: string, dest: string, r: { reason?: string | null; wallet?: number | null; message?: string | null }) {
  const what = kind === 'divert' ? 'دایورت به ' + dest : 'تماس خروجی با ' + dest;
  if (r.reason === 'international') return `${what} برقرار نشد: تماس بین‌المللی مجاز نیست`;
  if (r.reason === 'negative_balance') {
    const w = typeof r.wallet === 'number' ? ` (${faNum(r.wallet)} تومان)` : '';
    return `${what} برقرار نشد: شارژ پنل shsms منفی است${w}`;
  }
  return `${what} برقرار نشد: ${r.message || 'شارژ shsms کافی نیست'}`;
}

type Authorized = { ok?: boolean; billable?: boolean; allowed?: boolean; reason?: string | null; message?: string | null; wallet?: number | null; low?: boolean; negative?: boolean; low_threshold?: number };
type Balance = { number: string; known: boolean; wallet?: number; low?: boolean; negative?: boolean; owner?: string };

@Injectable()
export class CallBillingService implements OnModuleInit {
  private log = new Logger('CallBilling');
  /** authorize answers per number+destination type, kept briefly so a burst of legs makes one request */
  private authCache = new Map<string, { at: number; v: Authorized }>();
  private balCache = new Map<string, { at: number; v: Balance }>();
  private lowThreshold = LOW_BALANCE_DEFAULT;
  private busy = false;

  constructor(private db: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    setInterval(() => this.retryPending().catch(e => this.log.warn('retry: ' + (e as Error).message)), 60_000).unref();
  }

  get configured() { return !!(env.shsmsVoipBaseUrl && env.voipActivationSecret); }

  private async shsms<T>(path: string, body: any, timeoutMs: number): Promise<T> {
    const r = await fetch(env.shsmsVoipBaseUrl + '/api/v1/voip/calls/' + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.voipActivationSecret, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const j = await r.json().catch(() => null) as any;
    if (!r.ok || !j || j.ok === false) throw new Error(`shsms ${path} http ${r.status}${j?.message ? ': ' + j.message : ''}`);
    return j as T;
  }

  /** Before an outside leg: may it connect? Records the leg either way. Returns 'ok' or 'block'. */
  async authorize(q: Record<string, string>): Promise<'ok' | 'block'> {
    const leg = String(q.leg || '').slice(0, 80);
    const kind = q.kind === 'divert' ? 'divert' : 'out';
    const dest = normalizeDest(q.dst);
    const type = destType(dest);
    const tenantId = String(q.tenant || '').replace(/[^A-Za-z0-9_-]/g, '') || null;
    const did = String(q.did || '').replace(/\D+/g, '');
    const number = shsmsNumber(did);
    const base = {
      leg, kind, dest, destType: type, did: number || did, tenantId,
      callId: q.call ? 'C' + String(q.call).replace(/[^0-9.]/g, '') : null,
      chanCallId: q.chan ? 'C' + String(q.chan).replace(/[^0-9.]/g, '') : null,
    };
    if (!leg) return 'ok';

    // international is refused for every tenant number; everything else only matters for SHSMS numbers
    if (type === 'international' && tenantId) {
      await this.save({ ...base, status: 'blocked', reason: blockReason(kind, dest, { reason: 'international' }) });
      return 'block';
    }
    if (!number || !this.configured || !tenantId) return 'ok';

    const key = number + '|' + type;
    const hit = this.authCache.get(key);
    let a: Authorized | null = hit && Date.now() - hit.at < 10_000 ? hit.v : null;
    if (!a) {
      try {
        a = await this.shsms<Authorized>('authorize', { number, dest }, 2500);
        this.authCache.set(key, { at: Date.now(), v: a });
        if (typeof a.low_threshold === 'number') this.lowThreshold = a.low_threshold;
        if (typeof a.wallet === 'number') this.balCache.set(number, { at: Date.now(), v: { number, known: true, wallet: a.wallet, low: !!a.low, negative: !!a.negative } });
      } catch (e) {
        // billing down: let the call through and charge it later
        this.log.warn(`authorize ${number} → ${dest}: ${(e as Error).message}; allowing`);
        await this.save({ ...base, status: 'open', error: 'authorize: ' + (e as Error).message });
        return 'ok';
      }
    }
    if (a.billable === false) return 'ok';
    if (a.allowed === false) {
      await this.save({ ...base, status: 'blocked', reason: blockReason(kind, dest, a) });
      return 'block';
    }
    await this.save({ ...base, status: 'open' });
    return 'ok';
  }

  /** One row per leg; a retried check for the same leg keeps the first row. */
  private async save(row: { leg: string; kind: string; dest: string; destType: string; did: string; tenantId: string | null; callId: string | null; chanCallId: string | null; status: string; reason?: string; error?: string }) {
    await this.db.callCharge.upsert({ where: { leg: row.leg }, create: row, update: {} }).catch(e => this.log.warn('save ' + row.leg + ': ' + (e as Error).message));
  }

  /** The leg hung up: remember its answered seconds and charge it in the background. */
  async end(q: Record<string, string>) {
    const leg = String(q.leg || '').slice(0, 80);
    if (!leg) return;
    const row = await this.db.callCharge.findUnique({ where: { leg } });
    if (!row || row.status !== 'open') return;
    const billsec = Math.max(0, Math.min(86_400, Math.floor(+q.secs || 0)));
    // an unanswered divert leg (one of several phones ringing at once) is not worth a line in SHSMS
    const status = billsec === 0 && row.kind === 'divert' ? 'free' : 'ended';
    await this.db.callCharge.update({ where: { leg }, data: { billsec, status, endedAt: new Date() } });
    if (status === 'ended') setImmediate(() => this.charge(leg).catch(() => null));
  }

  async charge(leg: string) {
    const row = await this.db.callCharge.findUnique({ where: { leg } });
    if (!row || row.status !== 'ended') return;
    const tenant = row.tenantId ? await this.db.tenant.findUnique({ where: { id: row.tenantId }, select: { name: true } }).catch(() => null) : null;
    try {
      const r = await this.shsms<any>('charge', {
        external_id: row.leg, number: row.did, dest: row.dest, kind: row.kind === 'divert' ? 'divert' : 'outbound',
        billsec: row.billsec, started_at: String(Math.floor(((row.endedAt || row.createdAt).getTime()) / 1000) - row.billsec), tenant: tenant?.name || undefined,
      }, 10_000);
      if (r.billable === false) {
        await this.db.callCharge.update({ where: { leg }, data: { status: 'free', error: null } });
        return;
      }
      await this.db.callCharge.update({
        where: { leg },
        data: { status: 'charged', cost: +r.cost || 0, minutes: +r.minutes || 0, rate: +r.rate || 0, walletAfter: typeof r.wallet === 'number' ? r.wallet : null, error: null, tries: { increment: 1 } },
      });
      if (typeof r.wallet === 'number') {
        this.balCache.set(row.did, { at: Date.now(), v: { number: row.did, known: true, wallet: r.wallet, low: !!r.low, negative: !!r.negative } });
        for (const k of [...this.authCache.keys()]) if (k.startsWith(row.did + '|')) this.authCache.delete(k);
      }
    } catch (e) {
      const msg = (e as Error).message;
      // SHSMS down or not updated yet: keep retrying for a week; a request SHSMS rejects as invalid never succeeds
      const giveUp = / http 422/.test(msg) || Date.now() - row.createdAt.getTime() > 7 * 86400_000;
      await this.db.callCharge.update({ where: { leg }, data: { tries: row.tries + 1, error: msg.slice(0, 300), ...(giveUp ? { status: 'failed' } : {}) } });
    }
  }

  /** Every minute: charges SHSMS did not take yet, and legs whose end was never reported. */
  async retryPending() {
    if (this.busy || !this.configured) return;
    this.busy = true;
    try {
      // a leg still «open» after 6 h lost its hang-up report (API restart, crash): nothing to bill
      await this.db.callCharge.updateMany({ where: { status: 'open', createdAt: { lt: new Date(Date.now() - 6 * 3600_000) } }, data: { status: 'free', error: 'no hang-up report' } });
      // least recently tried first, so a leg that keeps failing does not hold up the others
      const rows = await this.db.callCharge.findMany({ where: { status: 'ended' }, orderBy: { updatedAt: 'asc' }, take: 50, select: { leg: true } });
      for (const r of rows) await this.charge(r.leg);
    } finally {
      this.busy = false;
    }
  }

  /** SHSMS wallet behind the given numbers (cached for a minute). */
  async balances(numbers: string[]): Promise<Balance[]> {
    const want = [...new Set(numbers.map(shsmsNumber).filter(Boolean))];
    const fresh = (n: string) => { const c = this.balCache.get(n); return c && Date.now() - c.at < 60_000 ? c.v : null; };
    const missing = want.filter(n => !fresh(n));
    if (missing.length && this.configured) {
      try {
        const r = await this.shsms<{ balances: Balance[] }>('balances', { numbers: missing }, 5000);
        for (const b of r.balances || []) {
          const n = shsmsNumber(b.number);
          if (n) this.balCache.set(n, { at: Date.now(), v: { ...b, number: n } });
        }
      } catch (e) {
        this.log.warn('balances: ' + (e as Error).message);
      }
    }
    return want.map(n => fresh(n) || this.balCache.get(n)?.v).filter((b): b is Balance => !!b && b.known);
  }

  /** The panel's view: SHSMS balance per tenant (only tenants with SHSMS numbers). */
  async status(me: Me) {
    const asg = await this.db.didAssignment.findMany({
      where: me.tenantId ? { tenantId: me.tenantId } : {},
      select: { did: true, tenantId: true, tenant: { select: { name: true } } },
    });
    const own = asg.filter(a => shsmsNumber(a.did));
    const bal = await this.balances(own.map(a => a.did));
    const byNum = new Map(bal.map(b => [b.number, b]));
    const tenants = new Map<string, { tenantId: string; tenant: string; numbers: { did: string; wallet: number; owner: string }[]; wallet: number | null; low: boolean; negative: boolean }>();
    for (const a of own) {
      const b = byNum.get(shsmsNumber(a.did));
      if (!b || typeof b.wallet !== 'number') continue;
      const t = tenants.get(a.tenantId) || { tenantId: a.tenantId, tenant: a.tenant?.name || '', numbers: [], wallet: null, low: false, negative: false };
      t.numbers.push({ did: a.did, wallet: b.wallet, owner: b.owner || '' });
      t.wallet = t.wallet === null ? b.wallet : Math.min(t.wallet, b.wallet);
      t.low = t.low || !!b.low;
      t.negative = t.negative || !!b.negative;
      tenants.set(a.tenantId, t);
    }
    const list = [...tenants.values()].sort((x, y) => (x.wallet ?? 0) - (y.wallet ?? 0));
    return { configured: this.configured, lowThreshold: this.lowThreshold, tenants: list };
  }

  /** Billing lines of the given calls, for the call list: cost, and why a leg was refused. */
  async forCalls(ids: string[]) {
    const out = new Map<string, { cost: number; minutes: number; legs: number; blocked: boolean; reason: string; pending: boolean }>();
    if (!ids.length) return out;
    const rows = await this.db.callCharge.findMany({
      where: { OR: [{ callId: { in: ids } }, { chanCallId: { in: ids } }] },
      orderBy: { createdAt: 'asc' },
    });
    const seen = new Set<string>();
    for (const r of rows) {
      const id = r.callId && ids.includes(r.callId) ? r.callId : r.chanCallId!;
      const k = id + '|' + r.leg;
      if (seen.has(k)) continue;
      seen.add(k);
      const o = out.get(id) || { cost: 0, minutes: 0, legs: 0, blocked: false, reason: '', pending: false };
      o.cost += r.cost;
      o.minutes += r.minutes;
      o.legs += 1;
      if (r.status === 'blocked') { o.blocked = true; o.reason = o.reason || r.reason || ''; }
      if (r.status === 'ended' || r.status === 'open') o.pending = true;
      out.set(id, o);
    }
    return out;
  }
}

/** Dialplan → API. Same guard as the other hooks: shared secret, loopback only. */
@Controller('hooks')
export class CallBillingHooksController {
  constructor(private billing: CallBillingService) {}

  private check(req: Request, s: string) {
    const ip = String(req.socket.remoteAddress || '').replace('::ffff:', '');
    if (s !== env.hookSecret || !['127.0.0.1', '::1'].includes(ip)) throw new ForbiddenException();
  }

  @Public()
  @Post('billauth')
  async billauth(@Req() req: Request, @Query('s') s: string, @Body() b: Record<string, string>) {
    this.check(req, s);
    return this.billing.authorize({ ...(req.query as any), ...(b || {}) });
  }

  @Public()
  @Post('billend')
  billend(@Req() req: Request, @Query('s') s: string, @Body() b: Record<string, string>) {
    this.check(req, s);
    // answer the hang-up handler at once; charging talks to SHSMS in the background
    this.billing.end({ ...(req.query as any), ...(b || {}) }).catch(() => null);
    return 'ok';
  }
}

@Controller('call-billing')
export class CallBillingController {
  constructor(private billing: CallBillingService) {}

  @Get('status')
  status(@CurrentUser() me: Me) {
    return this.billing.status(me);
  }
}
