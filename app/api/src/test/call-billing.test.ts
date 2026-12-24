import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generate } from '../asterisk/generator';
import { CallBillingService, blockReason, destType, normalizeDest } from '../call-billing';

const cfg = () => ({
  exts: [{ n: '201', name: 'T', sip: 'tnab_201', secret: 'x', tenantId: 'tnab' }],
  trunks: [{ id: 't31985', on: true, type: 'SIP', host: '1.2.3.4', name: 'p' }], vqs: [], ivrs: [], snds: [], routes: [],
  oroutes: [{ id: 'o2', on: true, name: 'tout', pats: '0X.', trunk: 't31985', tenantId: 'tnab', cli: '31985985', auto: true }],
  tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [],
  bset: { anon: false, action: 'hang' },
} as any);

const section = (text: string, name: string) => {
  const i = text.indexOf(`[${name}]`);
  assert.ok(i >= 0, `missing [${name}]`);
  const j = text.indexOf('\n[', i + 1);
  return text.slice(i, j < 0 ? undefined : j);
};

describe('SHSMS call billing — destinations', () => {
  it('classifies like SHSMS', () => {
    assert.equal(destType('22457450'), 'tehran');
    assert.equal(destType('02122457450'), 'tehran');
    assert.equal(destType('09121234567'), 'mobile');
    assert.equal(destType('+989121234567'), 'mobile');
    assert.equal(destType('۰۹۱۲۱۲۳۴۵۶۷'), 'mobile');
    assert.equal(destType('03132221111'), 'other');
    assert.equal(destType('00441234567890'), 'international');
    assert.equal(destType('115'), 'emergency');
    assert.equal(normalizeDest('00989121234567'), '09121234567');
  });

  it('says exactly why a leg was refused', () => {
    assert.match(blockReason('divert', '09121234567', { reason: 'negative_balance', wallet: -12000 }), /^دایورت به 09121234567 برقرار نشد: شارژ پنل shsms منفی است \(.*۱۲٬۰۰۰ تومان\)$/);
    assert.match(blockReason('out', '0044123', { reason: 'international' }), /تماس خروجی با 0044123 برقرار نشد: تماس بین‌المللی مجاز نیست/);
  });
});

describe('SHSMS call billing — dialplan', () => {
  const text = generate(cfg(), { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp/moh' }).files['extensions.conf'];

  it('tenant outbound calls are checked before dialling and refused when blocked', () => {
    const i = text.indexOf('Gosub(cc-billauth,s,1(${CC_USECLI},${CC_NUM},out))');
    assert.ok(i > 0);
    assert.ok(i < text.indexOf('Dial(PJSIP/${CC_NUM}@trunk-t31985', i));
    assert.match(text.slice(i), /GotoIf\(\$\["\$\{CC_BILLOK\}"="0"\]\?billno\)[\s\S]*n\(billno\),Congestion\(5\)/);
  });

  it('diverts to outside numbers are checked too; a refused divert just fails that leg', () => {
    const s = section(text, 'cc-outext');
    assert.ok(s.indexOf('Gosub(cc-billauth,s,1(${CC_OUTCLI},${EXTEN},divert))') < s.indexOf('Dial(PJSIP/${EXTEN}@trunk-t31985,60,b('));
    assert.match(s, /n\(billno\),Hangup\(21\)/);
    // platform calls (no tenant) are not billed
    assert.ok(s.indexOf('n(plat)') > s.indexOf('n(billno)'));
  });

  it('a leg that may go reports its answered seconds when it hangs up', () => {
    const a = section(text, 'cc-billauth');
    assert.match(a, /billauth\?s=s,leg=\$\{CC_BILLLEG\}&call=\$\{CHANNEL\(linkedid\)\}&chan=\$\{UNIQUEID\}&did=\$\{ARG1\}&dst=\$\{URIENCODE\(\$\{ARG2\}\)\}&kind=\$\{ARG3\}&tenant=\$\{CC_TENANT\}/);
    // an API that does not answer ("" ≠ "block") lets the call through
    assert.match(a, /GotoIf\(\$\["\$\{CC_BILL\}"="block"\]\?no\)/);
    assert.match(a, /hangup_handler_push\)=cc-billend,s,1\(\$\{CC_BILLLEG\}\)/);
    assert.match(section(text, 'cc-billend'), /billend\?s=s,leg=\$\{ARG1\}&secs=\$\{ANSWEREDTIME\}/);
  });
});

/** In-memory CallCharge table, enough for the service. */
function fakeDb(key: string | null) {
  const rows = new Map<string, any>();
  return {
    rows,
    // the tenant's SHSMS key lives in its «sms» settings, as for SMS and AI
    tenantConfig: { findUnique: async ({ where }: any) => (where.tenantId_key.key === 'sms' && key ? { data: { token: key } } : null) },
    callCharge: {
      upsert: async ({ where, create }: any) => { if (!rows.has(where.leg)) rows.set(where.leg, { tries: 0, billsec: 0, cost: 0, minutes: 0, rate: 0, createdAt: new Date(), ...create }); return rows.get(where.leg); },
      findUnique: async ({ where }: any) => rows.get(where.leg) || null,
      update: async ({ where, data }: any) => {
        const r = rows.get(where.leg);
        for (const [k, v] of Object.entries(data)) r[k] = v && typeof v === 'object' && 'increment' in (v as any) ? (r[k] || 0) + (v as any).increment : v;
        return r;
      },
      updateMany: async () => ({ count: 0 }),
      findMany: async ({ where }: any) => [...rows.values()].filter(r => r.status === where.status && (!where.createdAt || r.createdAt < where.createdAt.lt)),
    },
    tenant: { findUnique: async () => ({ name: 'بهتن ۲۴' }) },
    calls: new Map<string, any>(),
    call: { findUnique: async function ({ where }: any) { return (this as any).__db.calls.get(where.id) || null; } },
  } as any;
}

describe('SHSMS call billing — service', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  const setup = (answer: (path: string, body: any) => any, key: string | null = 'shsms_TENANT.key') => {
    const calls: { path: string; body: any; url: string; key: string }[] = [];
    globalThis.fetch = (async (url: string, init: any) => {
      const path = String(url).split('/').pop()!;
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ path, body, url: String(url), key: init.headers['X-API-Key'] });
      const r = answer(path, body);
      if (r instanceof Error) throw r;
      const st = r?.__status || 200;
      return { ok: st < 400, status: st, json: async () => r } as any;
    }) as any;
    const db = fakeDb(key);
    db.call.__db = db;
    return { svc: new CallBillingService(db), db, calls };
  };
  const leg = (over: Record<string, string> = {}) => ({ leg: 'L1', call: '1700000000.1', chan: '1700000000.1', did: '31985985', dst: '09121234567', kind: 'out', tenant: 'tnab', ...over });

  it('a negative wallet refuses the call and keeps the reason for the call list', async () => {
    const { svc, db } = setup(() => ({ ok: true, billable: true, allowed: false, reason: 'negative_balance', wallet: -400 }));
    assert.equal(await svc.authorize(leg({ kind: 'divert' })), 'block');
    const r = db.rows.get('L1');
    assert.equal(r.status, 'blocked');
    assert.equal(r.callId, 'C1700000000.1');
    assert.match(r.reason, /دایورت به 09121234567 برقرار نشد: شارژ پنل shsms منفی است/);
    const lines = await (svc as any).forCalls.call({ db: { callCharge: { findMany: async () => [r] } } }, ['C1700000000.1']);
    assert.equal(lines.get('C1700000000.1').blocked, true);
  });

  it('an allowed call is charged with its answered seconds once it hangs up', async () => {
    const { svc, db, calls } = setup(p => p === 'authorize' ? { ok: true, billable: true, allowed: true, wallet: 9000 } : { ok: true, billable: true, cost: 1800, minutes: 2, rate: 900, wallet: 7200 });
    assert.equal(await svc.authorize(leg()), 'ok');
    await svc.end({ leg: 'L1', secs: '61' });
    await new Promise(r => setTimeout(r, 20));
    const r = db.rows.get('L1');
    assert.equal(r.status, 'charged');
    assert.equal(r.cost, 1800);
    assert.equal(r.walletAfter, 7200);
    const charge = calls.find(c => c.path === 'charge')!;
    assert.deepEqual([charge.body.external_id, charge.body.number, charge.body.billsec, charge.body.kind, charge.body.tenant], ['L1', '31985985', 61, 'outbound', 'بهتن ۲۴']);
    // only the tenant's own SHSMS key, on the SHSMS account API
    assert.ok(calls.every(c => c.key === 'shsms_TENANT.key' && c.url.startsWith('https://shsms.ir/api/v1/calls/')));
  });

  it('SHSMS down: the call goes ahead and the charge is retried', async () => {
    let up = false;
    const { svc, db } = setup(p => (!up ? new Error('ECONNREFUSED') : p === 'charge' ? { ok: true, billable: true, cost: 300, minutes: 1, rate: 300, wallet: 100 } : { ok: true, allowed: true }));
    assert.equal(await svc.authorize(leg({ dst: '22457450' })), 'ok');
    await svc.end({ leg: 'L1', secs: '20' });
    await new Promise(r => setTimeout(r, 20));
    assert.equal(db.rows.get('L1').status, 'ended');
    assert.equal(db.rows.get('L1').tries, 1);
    up = true;
    await svc.retryPending();
    assert.equal(db.rows.get('L1').status, 'charged');
  });

  it('a lost hang-up report is recovered from the call row', async () => {
    const { svc, db, calls } = setup(p => p === 'authorize' ? { ok: true, allowed: true } : { ok: true, cost: 160, minutes: 2, rate: 80, wallet: 289360 });
    // the call was diverted to two mobiles; 09122978167 answered and talked 75 s
    await svc.authorize(leg({ leg: 'A', kind: 'divert', dst: '09122978167' }));
    await svc.authorize(leg({ leg: 'B', kind: 'divert', dst: '09010946457' }));
    for (const r of db.rows.values()) r.createdAt = new Date(Date.now() - 5 * 60_000);
    db.calls.set('C1700000000.1', { st: 'answered', dur: 75, opExt: '09122978167', startedAt: new Date() });
    await svc.retryPending();
    assert.equal(db.rows.get('A').status, 'charged');
    assert.equal(db.rows.get('A').billsec, 75);
    assert.equal(db.rows.get('B').status, 'free');
    assert.equal(calls.filter(c => c.path === 'charge').length, 1);
  });

  it('a leg whose call has not ended yet stays open', async () => {
    const { svc, db } = setup(() => ({ ok: true, allowed: true }));
    await svc.authorize(leg());
    db.rows.get('L1').createdAt = new Date(Date.now() - 5 * 60_000);
    await svc.retryPending();
    assert.equal(db.rows.get('L1').status, 'open');
  });

  it('a tenant without an SHSMS key cannot call or divert outside', async () => {
    const { svc, db, calls } = setup(() => ({ ok: true }), null);
    assert.equal(await svc.authorize(leg({ kind: 'divert', dst: '09122978167' })), 'block');
    assert.equal(calls.length, 0);
    assert.equal(db.rows.get('L1').status, 'blocked');
    assert.match(db.rows.get('L1').reason, /دایورت به 09122978167 برقرار نشد: کلید shsms/);
    // emergency still connects
    assert.equal(await svc.authorize(leg({ leg: 'E', dst: '115' })), 'ok');
  });

  it('a key SHSMS rejects blocks the call', async () => {
    const { svc, db } = setup(() => ({ __status: 401, message: 'Invalid API key.' }));
    assert.equal(await svc.authorize(leg()), 'block');
    assert.match(db.rows.get('L1').reason, /کلید shsms نامعتبر/);
  });

  it('the banner reads the wallet with the tenant key', async () => {
    const { svc, calls } = setup(() => ({ ok: true, wallet: 30000, low: true, negative: false, low_threshold: 50000 }));
    assert.deepEqual(await svc.balance('tnab'), { wallet: 30000, low: true, negative: false });
    assert.equal(calls[0].path, 'balance');
  });

  it('international numbers are refused without asking SHSMS', async () => {
    const { svc, db, calls } = setup(() => ({ ok: true }));
    assert.equal(await svc.authorize(leg({ dst: '00441234567890' })), 'block');
    assert.equal(calls.length, 0);
    assert.match(db.rows.get('L1').reason, /بین‌المللی/);
  });

  it('an unanswered divert leg is not reported', async () => {
    const { svc, db, calls } = setup(p => p === 'authorize' ? { ok: true, billable: true, allowed: true } : { ok: true });
    await svc.authorize(leg({ kind: 'divert' }));
    await svc.end({ leg: 'L1', secs: '' });
    await new Promise(r => setTimeout(r, 20));
    assert.equal(db.rows.get('L1').status, 'free');
    assert.equal(calls.filter(c => c.path === 'charge').length, 0);
  });
});
