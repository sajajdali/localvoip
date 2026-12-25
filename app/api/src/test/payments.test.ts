import { strict as assert } from 'assert';
import { afterEach, describe, it } from 'node:test';
import { PaymentsService, checkStatus, cleanMaliartCfg, invoiceNumber, renewRule } from '../payments';

const past = new Date(Date.now() - 86400e3), future = new Date(Date.now() + 5 * 86400e3);

describe('payment rules', () => {
  it('renewal: paid, free once ended, refused when admin-locked or disabled', () => {
    assert.deepEqual(renewRule({ active: true, expiresAt: past, priceToman: 500000 }).amount, 500000);
    assert.equal(renewRule({ active: true, expiresAt: future, priceToman: 500000 }).allowed, true);
    const free = renewRule({ active: true, expiresAt: past, priceToman: 0 });
    assert.equal(free.allowed && free.free, true);
    assert.equal(renewRule({ active: true, expiresAt: future, priceToman: 0 }).allowed, false);
    assert.equal(renewRule({ active: true, locked: true, expiresAt: past, priceToman: 0 }).allowed, true);
    assert.match(renewRule({ active: true, locked: true, expiresAt: future, priceToman: 10 }).why, /قفل/);
    assert.match(renewRule({ active: false, expiresAt: past, priceToman: 0 }).why, /غیرفعال/);
  });

  it('status must match the invoice, IRT and paid', () => {
    const row = { invoiceNumber: 'SUP-1', amount: 1000, authority: 'm1' };
    assert.deepEqual(checkStatus(row, { order_id: 'SUP-1', amount: 1000, currency: 'IRT', status: 'paid', reference_id: 'R9', payment_id: 'm1' }), { ok: true, reference: 'R9' });
    assert.deepEqual(checkStatus(row, { order_id: 'SUP-1', amount: 1000, currency: 'IRT', status: 'paid' }), { ok: true, reference: 'm1' });
    assert.equal((checkStatus(row, { order_id: 'SUP-1', amount: 999, currency: 'IRT', status: 'paid' }) as any).status, 'failed');
    assert.equal((checkStatus(row, { order_id: 'SUP-2', amount: 1000, currency: 'IRT', status: 'paid' }) as any).status, 'failed');
    assert.equal((checkStatus(row, { order_id: 'SUP-1', amount: 1000, currency: 'IRR', status: 'paid' }) as any).status, 'failed');
    assert.equal((checkStatus(row, { order_id: 'SUP-1', amount: 1000, currency: 'IRT', status: 'cancelled' }) as any).status, 'cancelled');
    assert.equal((checkStatus(row, { order_id: 'SUP-1', amount: 1000, currency: 'IRT', status: 'waiting' }) as any).status, 'pending');
  });

  it('invoice numbers and config', () => {
    assert.match(invoiceNumber('renew'), /^SUP-\d{14}-[A-Z]{6}$/);
    assert.match(invoiceNumber('storage'), /^STO-\d{14}-[A-Z]{6}$/);
    assert.deepEqual(cleanMaliartCfg({ enabled: false, baseUrl: 'https://maliart.ir/' }), { enabled: false, baseUrl: 'https://maliart.ir', timeoutSec: 20 });
  });
});

describe('Maliart flow', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  const setup = (tenant: any, remote: any = {}) => {
    const calls: { url: string; body: any }[] = [];
    globalThis.fetch = (async (url: any, init: any) => {
      const u = String(url); const body = init?.body ? JSON.parse(init.body) : null; calls.push({ url: u, body });
      const data = u.includes('action=create') ? { payment_id: 'mp1', payment_url: 'https://maliart.ir/pay/mp1', status: 'pending' } : remote.status;
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }) as any;
    const pays: any[] = [];
    const t = { id: 't1', slug: 'beth', name: 'bethan24', planPeriod: '1m', storageQuotaMb: 2048, ...tenant };
    const where = (r: any, w: any) => Object.entries(w).every(([k, v]: any) => v && typeof v === 'object' && !(v instanceof Date)
      ? ('notIn' in v ? !v.notIn.includes(r[k]) : 'not' in v ? r[k] !== v.not : 'gt' in v ? r[k] > v.gt : true) : r[k] === v);
    const db: any = {
      tenant: { findUnique: async () => t, update: async ({ data }: any) => Object.assign(t, data) },
      user: { findUnique: async () => ({ name: 'مدیر', phone: '09120001111' }) },
      configEntry: { findUnique: async () => null },
      tenantConfig: { findUnique: async () => null },
      auditLog: { create: async () => ({}) },
      tenantPayment: {
        create: async ({ data }: any) => { const r = { id: 'p' + (pays.length + 1), createdAt: new Date(), referenceId: null, authority: null, ...data }; pays.push(r); return r; },
        update: async ({ where: w, data }: any) => Object.assign(pays.find(p => p.id === w.id), data),
        updateMany: async ({ where: w, data }: any) => { const hit = pays.filter(p => where(p, w)); hit.forEach(p => Object.assign(p, data)); return { count: hit.length }; },
        findUnique: async ({ where: w }: any) => pays.find(p => p.id === w.id) || null,
        findFirst: async ({ where: w }: any) => pays.find(p => where(p, w)) || null,
        findMany: async ({ where: w }: any) => pays.filter(p => where(p, w)),
        count: async () => 0,
      },
    };
    db.$transaction = (fn: any) => fn(db);
    const tenants: any = { storagePackages: async () => [{ id: 's5', gb: 5, priceToman: 200000, title: '۵ گیگ', active: true }] };
    const smsCalls: any[] = [];
    const sms: any = { paid: async (p: any) => { smsCalls.push(p); return { status: 'sent' }; } };
    return { svc: new PaymentsService(db, tenants, sms), calls, pays, t, smsCalls };
  };
  const admin: any = { id: 'u1', name: 'مدیر', role: 'admin', tenantId: 't1' };

  it('renewal goes to Maliart, and only a verified paid status extends access, once', async () => {
    const { svc, calls, pays, t } = setup({ active: true, locked: true, expiresAt: past, priceToman: 500000 },
      { status: null });
    const r: any = await svc.start(admin, { kind: 'renew' }, 'https://voip.s8n.ir');
    assert.equal(r.mode, 'gateway');
    assert.equal(r.paymentUrl, 'https://maliart.ir/pay/mp1');
    const body = calls[0].body;
    assert.equal(calls[0].url, 'https://maliart.ir/payment.php?action=create');
    assert.equal(body.amount, 500000); assert.equal(body.currency, 'IRT'); assert.equal(body.type, 'support_renewal');
    assert.equal(body.return_url, 'https://voip.s8n.ir/api/pay/callback?payment=p1');
    assert.equal(pays[0].status, 'pending'); assert.equal(pays[0].authority, 'mp1');

    // the browser says nothing reliable; Maliart says still waiting → nothing changes
    (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ success: true, data: { order_id: pays[0].invoiceNumber, amount: 500000, currency: 'IRT', status: 'pending' } }) });
    let to = await svc.callback({ payment: 'p1' });
    assert.match(to!, /pay=pending/);
    assert.equal(t.locked, true);

    (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ success: true, data: { order_id: pays[0].invoiceNumber, amount: 500000, currency: 'IRT', status: 'paid', reference_id: 'REF7', payment_id: 'mp1' } }) });
    to = await svc.callback({ payment: 'p1' });
    assert.match(to!, /pay=success/);
    assert.equal(t.locked, false);
    const exp = t.expiresAt.getTime();
    assert.ok(exp > Date.now() + 29 * 86400e3);
    assert.equal(pays[0].status, 'paid'); assert.equal(pays[0].referenceId, 'REF7');
    await svc.callback({ payment: 'p1' });
    assert.equal(t.expiresAt.getTime(), exp, 'a second callback does not extend again');
  });

  it('the «paid» SMS goes once per real payment, never for a free renewal', async () => {
    const a = setup({ active: true, locked: false, expiresAt: past, priceToman: 1000 });
    await a.svc.start(admin, { kind: 'renew' }, 'https://x');
    (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ success: true, data: { order_id: a.pays[0].invoiceNumber, amount: 1000, currency: 'IRT', status: 'paid', reference_id: 'R5' } }) });
    await a.svc.callback({ payment: 'p1' });
    await a.svc.callback({ payment: 'p1' });
    await a.svc.reconcile('t1');
    assert.equal(a.smsCalls.length, 1);
    assert.equal(a.smsCalls[0].referenceId, 'R5');
    const b = setup({ active: true, locked: false, expiresAt: past, priceToman: 0 });
    await b.svc.start(admin, { kind: 'renew' }, 'https://x');
    assert.equal(b.smsCalls.length, 0);
  });

  it('no price set and ended: free renewal at once, no gateway', async () => {
    const { svc, calls, pays, t } = setup({ active: true, locked: false, expiresAt: past, priceToman: 0 });
    const r: any = await svc.start(admin, { kind: 'renew' }, 'https://voip.s8n.ir');
    assert.equal(r.mode, 'free');
    assert.equal(calls.length, 0);
    assert.equal(pays[0].status, 'free');
    assert.ok(t.expiresAt.getTime() > Date.now());
    await assert.rejects(svc.start(admin, { kind: 'renew' }, 'https://voip.s8n.ir'), /رایگان است/);
  });

  it('storage package: wrong amount from Maliart is refused, a right one adds the space', async () => {
    const { svc, pays, t } = setup({ active: true, expiresAt: future, priceToman: 0 });
    await svc.start(admin, { kind: 'storage', packageId: 's5' }, 'https://voip.s8n.ir');
    assert.equal(pays[0].amount, 200000);
    (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ success: true, data: { order_id: pays[0].invoiceNumber, amount: 1000, currency: 'IRT', status: 'paid' } }) });
    assert.match((await svc.callback({ payment: 'p1' }))!, /pay=failed/);
    assert.equal(t.storageQuotaMb, 2048);
    (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ success: true, data: { order_id: pays[0].invoiceNumber, amount: 200000, currency: 'IRT', status: 'paid', reference_id: 'R1' } }) });
    assert.match((await svc.callback({ payment: 'p1' }))!, /pay=success/);
    assert.equal(t.storageQuotaMb, 2048 + 5 * 1024);
  });

  it('only the tenant admin pays; a failed create marks the invoice failed', async () => {
    const { svc, pays } = setup({ active: true, expiresAt: past, priceToman: 1000 });
    await assert.rejects(svc.start({ ...admin, role: 'operator' }, { kind: 'renew' }, 'https://x'), /فقط مدیر/);
    (globalThis as any).fetch = async () => ({ ok: false, status: 500, json: async () => ({ success: false, message: 'درگاه در دسترس نیست' }) });
    await assert.rejects(svc.start(admin, { kind: 'renew' }, 'https://x'), /درگاه در دسترس نیست/);
    assert.equal(pays[0].status, 'failed');
  });
});
