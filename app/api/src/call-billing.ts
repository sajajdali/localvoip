/**
 * Call billing through SHSMS (shsms.ir): outbound calls and calls diverted to an outside number
 * are charged per started minute to the tenant's own SHSMS account, identified only by the tenant's
 * SHSMS key (the same key its SMS and AI use). A tenant without a key is not billed.
 * Rates live in SHSMS (admin → call numbers).
 *
 *   dialplan, before every outside leg  → POST /hooks/billauth  → "ok" | "block"
 *   dialplan, when that leg hangs up     → POST /hooks/billend   (answered seconds)
 *   this service (X-API-Key: tenant key) → SHSMS /api/v1/calls/{authorize,charge,balance}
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
import { SHSMS_PROD_BASE } from './shsms';
import { readShsmsAccountKey } from './shsms-account';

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

export const faNum = (n: number) => Math.round(n).toLocaleString('fa-IR');

/** Why a leg was refused, as the panel shows it. */
export function blockReason(kind: string, dest: string, r: { reason?: string | null; wallet?: number | null; message?: string | null }) {
  const what = kind === 'divert' ? 'دایورت به ' + dest : 'تماس خروجی با ' + dest;
  if (r.reason === 'international') return `${what} برقرار نشد: تماس بین‌المللی مجاز نیست`;
  if (r.reason === 'no_key') return `${what} برقرار نشد: کلید shsms در تنظیمات پیامک وارد نشده است`;
  if (r.reason === 'bad_key') return `${what} برقرار نشد: کلید shsms نامعتبر است (در تنظیمات پیامک درستش کنید)`;
  if (r.reason === 'negative_balance') {
    const w = typeof r.wallet === 'number' ? ` (${faNum(r.wallet)} تومان)` : '';
    return `${what} برقرار نشد: شارژ پنل shsms منفی است${w}`;
  }
  return `${what} برقرار نشد: ${r.message || 'شارژ shsms کافی نیست'}`;
}

type Authorized = { ok?: boolean; allowed?: boolean; reason?: string | null; message?: string | null; wallet?: number | null; low?: boolean; negative?: boolean; low_threshold?: number };
type Balance = { wallet: number; low: boolean; negative: boolean; low_threshold?: number };

@Injectable()
export class CallBillingService implements OnModuleInit {
  private log = new Logger('CallBilling');
  /** authorize answers per tenant+destination type, kept briefly so a burst of legs makes one request */
  private authCache = new Map<string, { at: number; v: Authorized }>();
  private balCache = new Map<string, { at: number; v: Balance }>();
  private keyCache = new Map<string, { at: number; key: string }>();
  private lowThreshold = LOW_BALANCE_DEFAULT;
  private busy = false;

  constructor(private db: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    setInterval(() => this.retryPending().catch(e => this.log.warn('retry: ' + (e as Error).message)), 60_000).unref();
  }

  /** The tenant's own SHSMS key — the same one its SMS and AI use. No key: the tenant is not billed. */
  private async keyFor(tenantId: string | null | undefined): Promise<string> {
    if (!tenantId) return '';
    const hit = this.keyCache.get(tenantId);
    if (hit && Date.now() - hit.at < 60_000) return hit.key;
    const key = await readShsmsAccountKey(this.db, tenantId).catch(() => '');
    this.keyCache.set(tenantId, { at: Date.now(), key });
    return key;
  }

  private async shsms<T>(key: string, method: 'GET' | 'POST', path: string, body: any, timeoutMs: number): Promise<T> {
    const r = await fetch(SHSMS_PROD_BASE + '/api/v1/calls/' + path, {
      method,
      headers: { 'X-API-Key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
      ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const j = await r.json().catch(() => null) as any;
    if (!r.ok || !j || j.ok === false) throw new Error(`shsms ${path} http ${r.status}${j?.message ? ': ' + j.message : ''}`);
    return j as T;
  }

  private remember(tenantId: string, b: Partial<Balance> & { wallet?: number | null }) {
    if (typeof b.wallet !== 'number') return;
    if (typeof b.low_threshold === 'number') this.lowThreshold = b.low_threshold;
    this.balCache.set(tenantId, { at: Date.now(), v: { wallet: b.wallet, low: !!b.low, negative: !!b.negative } });
  }

  /** Before an outside leg: may it connect? Records the leg either way. Returns 'ok' or 'block'. */
  async authorize(q: Record<string, string>): Promise<'ok' | 'block'> {
    const leg = String(q.leg || '').slice(0, 80);
    const kind = q.kind === 'divert' ? 'divert' : 'out';
    const dest = normalizeDest(q.dst);
    const type = destType(dest);
    const tenantId = String(q.tenant || '').replace(/[^A-Za-z0-9_-]/g, '') || null;
    const did = String(q.did || '').replace(/\D+/g, '').slice(-12);
    const base = {
      leg, kind, dest, destType: type, did, tenantId,
      callId: q.call ? 'C' + String(q.call).replace(/[^0-9.]/g, '') : null,
      chanCallId: q.chan ? 'C' + String(q.chan).replace(/[^0-9.]/g, '') : null,
    };
    if (!leg || !tenantId) return 'ok';

    // international is refused for every tenant
    if (type === 'international') {
      await this.save({ ...base, status: 'blocked', reason: blockReason(kind, dest, { reason: 'international' }) });
      return 'block';
    }
    // emergency numbers always connect
    if (type === 'emergency') return 'ok';
    const key = await this.keyFor(tenantId);
    // no SHSMS key = no account to charge: outside calls do not connect until the tenant enters one
    if (!key) {
      await this.save({ ...base, status: 'blocked', reason: blockReason(kind, dest, { reason: 'no_key' }) });
      return 'block';
    }

    const ck = tenantId + '|' + type;
    const hit = this.authCache.get(ck);
    let a: Authorized | null = hit && Date.now() - hit.at < 10_000 ? hit.v : null;
    if (!a) {
      try {
        a = await this.shsms<Authorized>(key, 'POST', 'authorize', { dest, number: did || undefined }, 2500);
        this.authCache.set(ck, { at: Date.now(), v: a });
        this.remember(tenantId, a as any);
      } catch (e) {
        if (/ http 40[13]\b/.test((e as Error).message)) {
          // SHSMS refused the key itself: there is no account to charge
          await this.save({ ...base, status: 'blocked', reason: blockReason(kind, dest, { reason: 'bad_key' }) });
          return 'block';
        }
        // billing down: let the call through and charge it later
        this.log.warn(`authorize ${tenantId} → ${dest}: ${(e as Error).message}; allowing`);
        await this.save({ ...base, status: 'open', error: 'authorize: ' + (e as Error).message });
        return 'ok';
      }
    }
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
    const key = await this.keyFor(row.tenantId);
    if (!key) {
      // the tenant removed its key: there is no account to charge
      await this.db.callCharge.update({ where: { leg }, data: { status: 'free', error: 'no shsms key' } });
      return;
    }
    const tenant = row.tenantId ? await this.db.tenant.findUnique({ where: { id: row.tenantId }, select: { name: true } }).catch(() => null) : null;
    try {
      const r = await this.shsms<any>(key, 'POST', 'charge', {
        external_id: row.leg, number: row.did || undefined, dest: row.dest, kind: row.kind === 'divert' ? 'divert' : 'outbound',
        billsec: row.billsec, started_at: String(Math.floor(((row.endedAt || row.createdAt).getTime()) / 1000) - row.billsec), tenant: tenant?.name || undefined,
      }, 10_000);
      await this.db.callCharge.update({
        where: { leg },
        data: { status: 'charged', cost: +r.cost || 0, minutes: +r.minutes || 0, rate: +r.rate || 0, walletAfter: typeof r.wallet === 'number' ? r.wallet : null, error: null, tries: { increment: 1 } },
      });
      if (row.tenantId) {
        this.remember(row.tenantId, r);
        for (const k of [...this.authCache.keys()]) if (k.startsWith(row.tenantId + '|')) this.authCache.delete(k);
      }
    } catch (e) {
      const msg = (e as Error).message;
      // SHSMS down: keep retrying for a week; a request SHSMS rejects (bad key, invalid) never succeeds as is
      const giveUp = / http 422/.test(msg) || Date.now() - row.createdAt.getTime() > 7 * 86400_000;
      await this.db.callCharge.update({ where: { leg }, data: { tries: row.tries + 1, error: msg.slice(0, 300), ...(giveUp ? { status: 'failed' } : {}) } });
    }
  }

  /** Every minute: charges SHSMS did not take yet, and legs whose end was never reported. */
  async retryPending() {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.recoverLost();
      // least recently tried first, so a leg that keeps failing does not hold up the others
      const rows = await this.db.callCharge.findMany({ where: { status: 'ended' }, orderBy: { updatedAt: 'asc' }, take: 50, select: { leg: true } });
      for (const r of rows) await this.charge(r.leg);
    } finally {
      this.busy = false;
    }
  }

  /**
   * A leg whose hang-up report never arrived (the API was restarting, say) is still «open». Once the
   * call itself is in the call list it has ended, and its row says how long the talk was: an outbound
   * leg's call is that call; a divert leg talked only if it is the number that answered the call.
   */
  async recoverLost() {
    const rows = await this.db.callCharge.findMany({ where: { status: 'open', createdAt: { lt: new Date(Date.now() - 2 * 60_000) } }, orderBy: { createdAt: 'asc' }, take: 100 });
    for (const r of rows) {
      const id = r.kind === 'out' ? r.chanCallId || r.callId : r.callId;
      const call = id ? await this.db.call.findUnique({ where: { id }, select: { st: true, dur: true, opExt: true, startedAt: true } }) : null;
      if (!call) {
        // no call row either: after 6 h there is nothing left to go by
        if (r.createdAt.getTime() < Date.now() - 6 * 3600_000) await this.db.callCharge.update({ where: { leg: r.leg }, data: { status: 'free', error: 'no hang-up report' } });
        continue;
      }
      const talked = call.st === 'answered' || call.st === 'transferred';
      const same = (a: string | null) => !!a && normalizeDest(a).slice(-10) === normalizeDest(r.dest).slice(-10);
      const billsec = talked && (r.kind === 'out' || same(call.opExt)) ? Math.max(0, call.dur) : 0;
      const status = billsec === 0 && r.kind === 'divert' ? 'free' : 'ended';
      await this.db.callCharge.update({ where: { leg: r.leg }, data: { billsec, status, endedAt: new Date(), error: 'hang-up report lost; duration from the call row' } });
      if (status === 'ended') await this.charge(r.leg);
    }
  }

  /** SHSMS wallet of one tenant's account (cached for a minute); null when it has no key or SHSMS does not answer. */
  async balance(tenantId: string): Promise<Balance | null> {
    const c = this.balCache.get(tenantId);
    if (c && Date.now() - c.at < 60_000) return c.v;
    const key = await this.keyFor(tenantId);
    if (!key) return null;
    try {
      const b = await this.shsms<Balance>(key, 'GET', 'balance', null, 5000);
      this.remember(tenantId, b);
      return this.balCache.get(tenantId)!.v;
    } catch (e) {
      this.log.warn(`balance ${tenantId}: ${(e as Error).message}`);
      return c ? c.v : null;
    }
  }

  /** The panel's view: SHSMS balance per tenant (tenants that entered their SHSMS key). */
  async status(me: Me) {
    const tenants = me.tenantId
      ? await this.db.tenant.findMany({ where: { id: me.tenantId }, select: { id: true, name: true } })
      : await this.db.tenant.findMany({ where: { active: true }, select: { id: true, name: true } });
    const list: { tenantId: string; tenant: string; wallet: number; low: boolean; negative: boolean }[] = [];
    for (const t of tenants) {
      const b = await this.balance(t.id);
      if (b) list.push({ tenantId: t.id, tenant: t.name, wallet: b.wallet, low: b.low, negative: b.negative });
    }
    list.sort((x, y) => x.wallet - y.wallet);
    return { lowThreshold: this.lowThreshold, tenants: list };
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
