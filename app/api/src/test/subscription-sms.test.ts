import { strict as assert } from 'assert';
import { afterEach, describe, it } from 'node:test';
import { SubscriptionSmsService, stageOf, cleanSubCfg } from '../subscription-sms';

const H = 3600e3, DAY = 24 * H;
/** an instant at a Tehran wall-clock time: 2026-12-25 + dayOffset, hh:mm Tehran (UTC+3:30) */
const teh = (dayOffset: number, hh = 10, mm = 0) => Date.UTC(2026, 11, 25 + dayOffset, hh, mm) - 3.5 * H;

describe('reminder stage (Tehran calendar days)', () => {
  const now = teh(0, 10);
  const at = (d: number, hh = 12) => new Date(teh(d, hh));
  it('picks only the current stage', () => {
    assert.equal(stageOf(at(31), now), null);
    assert.equal(stageOf(at(30), now)!.kind, 'r30');
    assert.equal(stageOf(at(15), now)!.kind, 'r30');
    assert.equal(stageOf(at(14), now)!.kind, 'r14');
    assert.equal(stageOf(at(4), now)!.kind, 'r14');
    assert.equal(stageOf(at(3), now)!.kind, 'r3');
    assert.equal(stageOf(at(1), now)!.kind, 'r3');
    assert.equal(stageOf(at(0, 23), now)!.kind, 'day');
    assert.equal(stageOf(at(0, 0), now)!.kind, 'day', 'ended at 00:30 today: still «day»');
    assert.equal(stageOf(at(-1), now)!.kind, 'expired');
    assert.equal(stageOf(at(-7), now)!.kind, 'expired');
    assert.equal(stageOf(at(-8), now), null, 'long-expired tenants get nothing');
    assert.equal(stageOf(null, now), null);
  });
  it('uses the Tehran date, not UTC', () => {
    // ends 00:15 Tehran on the 26th = 20:45 UTC on the 25th: from the 25th it is 1 day away, not «today»
    assert.equal(stageOf(new Date(teh(1, 0, 15)), teh(0, 13))!.kind, 'r3');
  });
});

describe('subscription SMS: once per cycle', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  const setup = (o: { expiresAt: number; phone?: string | null; templates?: boolean; fail?: () => boolean; plan?: string }) => {
    const sent: { kind: string; to: string; params: string[] }[] = [];
    globalThis.fetch = (async (url: any) => {
      const u = new URL(String(url));
      if (o.fail && o.fail()) return { ok: false, status: 500, json: async () => ({ message: 'down' }) };
      const params = [...u.searchParams.entries()].filter(([k]) => k.startsWith('param')).map(([, v]) => v);
      sent.push({ kind: u.searchParams.get('template')!, to: u.searchParams.get('receptor')!, params });
      return { ok: true, status: 200, json: async () => ({ status: true }) };
    }) as any;
    const t: any = { id: 't1', name: 'bethan24', active: true, locked: false, planPeriod: o.plan || '1y', priceToman: 500000, expiresAt: new Date(o.expiresAt) };
    const user: any = { id: 'u1', tenantId: 't1', role: 'admin', active: true, name: 'مدیر', phone: o.phone === undefined ? '09121234567' : o.phone, createdAt: new Date(0) };
    const notices: any[] = [];
    const cfg = { templates: o.templates !== false };
    const tpl = (k: string) => (cfg.templates ? { template: 'sub-' + k } : {});
    const db: any = {
      configEntry: {
        findUnique: async ({ where }: any) => where.key === 'sms' ? { data: { token: 'k' } }
          : where.key === 'subscriptionSms' ? { data: { r30: tpl('r30'), r14: tpl('r14'), r3: tpl('r3'), day: tpl('day'), expired: tpl('expired'), paid: tpl('paid') } } : null,
      },
      tenantConfig: { findUnique: async () => null },
      tenant: { findMany: async () => (t.active && t.expiresAt ? [t] : []), findUnique: async () => t },
      user: { findMany: async () => [user] },
      tenantNotice: {
        findUnique: async ({ where }: any) => { const w = where.tenantId_kind_cycle; return notices.find(n => n.tenantId === w.tenantId && n.kind === w.kind && n.cycle === w.cycle) || null; },
        create: async ({ data }: any) => {
          if (notices.some(n => n.tenantId === data.tenantId && n.kind === data.kind && n.cycle === data.cycle)) throw new Error('unique');
          const r = { id: 'n' + notices.length, attempts: 1, ...data }; notices.push(r); return r;
        },
        update: async ({ where, data }: any) => Object.assign(notices.find(n => n.id === where.id), data),
        updateMany: async ({ where, data }: any) => {
          const hit = notices.filter(n => n.id === where.id && n.status === where.status && n.attempts === where.attempts);
          hit.forEach(n => Object.assign(n, data)); return { count: hit.length };
        },
      },
    };
    return { svc: new SubscriptionSmsService(db), sent, t, user, cfg, notices };
  };
  /** run the 10-minute scheduler over Tehran days [from, to], several times a day (also at night) */
  const days = async (svc: SubscriptionSmsService, from: number, to: number) => {
    for (let d = from; d <= to; d++) for (const hh of [3, 9, 10, 14, 19, 22]) await svc.tick(teh(d, hh, 5));
  };
  const kinds = (sent: any[]) => sent.map(s => s.kind.replace('sub-', ''));

  it('a full cycle sends each reminder exactly once, in order, never at night', async () => {
    const { svc, sent } = setup({ expiresAt: teh(40, 12) });
    await days(svc, 0, 60);
    assert.deepEqual(kinds(sent), ['r30', 'r14', 'r3', 'day', 'expired']);
    assert.ok(sent.every(s => s.to === '09121234567'));
    assert.deepEqual(sent[0].params, ['bethan24', '30', new Date(teh(40, 12)).toLocaleDateString('fa-IR-u-nu-latn', { timeZone: 'Asia/Tehran' })]);
  });

  it('platform admin renews after «2 weeks»: nothing more for the old end date, a new cycle later', async () => {
    const { svc, sent, t } = setup({ expiresAt: teh(20, 12) });
    await days(svc, 0, 8); // 20..12 days left → r30, r14
    assert.deepEqual(kinds(sent), ['r30', 'r14']);
    t.expiresAt = new Date(teh(20 + 365, 12)); // renewed a year from the old end
    await days(svc, 9, 40);
    assert.deepEqual(kinds(sent), ['r30', 'r14'], 'no «3 days», «today» or «ended» for the old date');
    await days(svc, 355, 357);
    assert.deepEqual(kinds(sent), ['r30', 'r14', 'r30'], 'the new cycle starts its own reminders');
  });

  it('the tenant renews after it ended: no second «ended», and the paid SMS goes once', async () => {
    const { svc, sent, t } = setup({ expiresAt: teh(2, 12) });
    await days(svc, 0, 4);
    assert.deepEqual(kinds(sent), ['r3', 'day', 'expired']);
    t.expiresAt = new Date(teh(4, 12) + 365 * DAY);
    await svc.paid({ id: 'p1', tenantId: 't1', amount: 500000, referenceId: 'REF7', kind: 'renew' });
    await svc.paid({ id: 'p1', tenantId: 't1', amount: 500000, referenceId: 'REF7', kind: 'renew' });
    await days(svc, 5, 30);
    assert.deepEqual(kinds(sent), ['r3', 'day', 'expired', 'paid']);
    assert.deepEqual(sent[3].params, ['bethan24', '500,000', 'REF7']);
  });

  it('monthly plan renewed two days before the end: «3 days» was sent; no «today», «ended», nor «a month left» at once', async () => {
    const { svc, sent, t } = setup({ expiresAt: teh(3, 12), plan: '1m' });
    await days(svc, 0, 1);
    t.expiresAt = new Date(teh(3, 12) + 30 * DAY); // one more month: 32 days away now
    await days(svc, 2, 5);
    assert.deepEqual(kinds(sent), ['r3']);
    await days(svc, 6, 40);
    assert.deepEqual(kinds(sent), ['r3', 'r14', 'r3', 'day', 'expired'], 'the new month: 2 weeks, 3 days, today, ended');
  });

  it('weekly plan: only «3 days», «today» and «ended»', async () => {
    const { svc, sent } = setup({ expiresAt: teh(7, 12), plan: '1w' });
    await days(svc, 0, 12);
    assert.deepEqual(kinds(sent), ['r3', 'day', 'expired']);
  });

  it('no template or no mobile: nothing recorded, so it goes once fixed (if still due)', async () => {
    const s = setup({ expiresAt: teh(10, 12), templates: false, phone: '' });
    await days(s.svc, 0, 1);
    assert.equal(s.sent.length, 0); assert.equal(s.notices.length, 0);
    s.cfg.templates = true;
    await days(s.svc, 2, 2);
    assert.equal(s.sent.length, 0, 'still no mobile');
    s.user.phone = '۰۹۱۲۱۲۳۴۵۶۷';
    await days(s.svc, 3, 5);
    assert.deepEqual(kinds(s.sent), ['r14']);
    assert.equal(s.sent[0].to, '09121234567');
  });

  it('a failed send is retried at most 3 times, never after it went through', async () => {
    let fails = 2;
    const s = setup({ expiresAt: teh(10, 12), fail: () => fails-- > 0 });
    await days(s.svc, 0, 3);
    assert.deepEqual(kinds(s.sent), ['r14']);
    assert.equal(s.notices[0].attempts, 3);
    let always = true;
    const s2 = setup({ expiresAt: teh(10, 12), fail: () => always });
    await days(s2.svc, 0, 3);
    always = false;
    await days(s2.svc, 4, 5);
    assert.equal(s2.sent.length, 0, 'gave up after 3 failures in this stage');
  });

  it('disabled kind is not sent', async () => {
    assert.equal(cleanSubCfg({ r3: { on: false, template: 'x' } }).r3.on, false);
    assert.equal(cleanSubCfg({ r3: { template: 'bad name!' } }).r3.template, '');
  });
});
