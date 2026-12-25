import { strict as assert } from 'assert';
import { describe, it } from 'node:test';
import { hashResetCode, normalizeIranMobile } from '../password-reset';

describe('password reset helpers', () => {
  it('normalizes Iranian mobiles', () => {
    assert.equal(normalizeIranMobile('09121234567'), '09121234567');
    assert.equal(normalizeIranMobile('9121234567'), '09121234567');
    assert.equal(normalizeIranMobile('+98 912 123 4567'), '09121234567');
    assert.equal(normalizeIranMobile('۰۹۱۲۱۲۳۴۵۶۷'), '09121234567');
    assert.equal(normalizeIranMobile('02112345678'), '');
  });
  it('hashes the same code stably and differently per user', () => {
    const a = hashResetCode('admin', '123456');
    assert.equal(a, hashResetCode('admin', '123456'));
    assert.notEqual(a, hashResetCode('sina', '123456'));
    assert.notEqual(a, hashResetCode('admin', '123457'));
  });
});

import { afterEach } from 'node:test';
import { PasswordResetService, resetParams, cleanResetSms, maskMobile } from '../password-reset';

describe('reset SMS template', () => {
  it('fills the params in order', () => {
    assert.deepEqual(resetParams([{ kind: 'var', v: 'code' }, { kind: 'text', v: 'نورون' }, { kind: 'var', v: 'minutes' }, { kind: 'var', v: 'username' }], { code: '123456', minutes: 5, username: 'op1' }), ['123456', 'نورون', '5', 'op1']);
    assert.deepEqual(cleanResetSms({ text: 'old free text', template: '' }), { template: '', params: [{ kind: 'var', v: 'code' }] });
    assert.equal(maskMobile('09121234567'), '0912•••4567');
  });
});

describe('forgot password by mobile, step by step', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  const setup = (users: any[], cfg: any = { template: 'reset-otp', params: [{ kind: 'var', v: 'code' }] }) => {
    const sent: { url: string; body: any }[] = [];
    globalThis.fetch = (async (url: any, init: any) => { sent.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null }); return { ok: true, status: 200, json: async () => ({ status: true }) }; }) as any;
    const saved: any = {};
    const db: any = {
      user: {
        findMany: async () => users.filter(u => u.active),
        findUnique: async ({ where }: any) => users.find(u => u.id === where.id) || null,
        update: async ({ where, data }: any) => { saved[where.id] = data.password; return {}; },
      },
      tenant: { findMany: async () => [{ id: 't1', name: 'bethan24' }] },
      auditLog: { create: async () => ({}) },
      configEntry: { findUnique: async ({ where }: any) => (where.key === 'sms' ? { data: { token: 'k' } } : where.key === 'passwordResetSms' && cfg ? { data: cfg } : null) },
      tenantConfig: { findUnique: async () => null },
    };
    return { svc: new PasswordResetService(db), sent, saved };
  };
  const users = [
    { id: 'u1', username: 'admin1', name: 'مدیر', phone: '+98 912 000 1111', active: true, tenantId: 't1' },
    { id: 'u2', username: 'op1', name: 'اپراتور', phone: '09120001111', active: true, tenantId: 't1' },
    { id: 'u3', username: 'old', name: 'قدیمی', phone: '09120001111', active: false, tenantId: 't1' },
  ];
  const codeOf = (url: string) => new URL(url).searchParams.get('param[0]')!;

  it('texts the code with the SHSMS template, verifies it, then sets the chosen account\'s password', async () => {
    const { svc, sent, saved } = setup(users);
    const r = await svc.request('۰۹۱۲۰۰۰۱۱۱۱', '1.1.1.1');
    assert.equal(r.mobile, '0912•••1111');
    assert.match(sent[0].url, /\/sendms\?receptor=09120001111&template=reset-otp&param%5B0%5D=\d{6}$/);
    const code = codeOf(sent[0].url);
    await assert.rejects(svc.verify('09120001111', code === '000000' ? '111111' : '000000', '1.1.1.2'), /کد اشتباه است/);
    const v = await svc.verify('09120001111', code, '1.1.1.3');
    assert.deepEqual(v.accounts.map((a: any) => a.username), ['admin1', 'op1']);
    await assert.rejects(svc.confirm(v.ticket, '', 'secret1', '1.1.1.4'), /حساب را انتخاب کنید/);
    await assert.rejects(svc.confirm(v.ticket, 'u3', 'secret1', '1.1.1.5'), /حساب را انتخاب کنید/);
    const c = await svc.confirm(v.ticket, 'u2', 'secret1', '1.1.1.6');
    assert.equal(c.username, 'op1');
    assert.ok(saved.u2 && !saved.u1);
    await assert.rejects(svc.confirm(v.ticket, 'u1', 'secret1', '1.1.1.7'), /از اول شروع کنید/);
  });

  it('an unknown number gets the same answer and no SMS', async () => {
    const { svc, sent } = setup(users);
    const r = await svc.request('09359999999', '2.2.2.2');
    assert.equal(r.ok, true);
    assert.equal(sent.length, 0);
  });

  it('no template set: no SMS, a clear message', async () => {
    const { svc, sent } = setup(users, null);
    await assert.rejects(svc.request('09120001111', '3.3.3.3'), /راه‌اندازی نشده/);
    assert.equal(sent.length, 0);
  });

  it('the admin must name a template that carries the code', async () => {
    const { svc } = setup(users);
    const me: any = { id: 'a', name: 'مدیر', role: 'admin', tenantId: null };
    await assert.rejects(svc.saveSmsSettings({ template: '', params: [{ kind: 'var', v: 'code' }] }, me), /نام الگوی SHSMS/);
    await assert.rejects(svc.saveSmsSettings({ template: 'reset', params: [{ kind: 'var', v: 'name' }] }, me), /کد تأیید/);
  });
});

import { parseBudget } from '../sms';
describe('SHSMS credit check', () => {
  it('reads the current and the legacy answer', () => {
    assert.deepEqual(parseBudget(200, { wallet: 289520, has_active_package: true, package: 'برنزی', end_at: '2027-01-30' }), { balance: '289,520', package: 'برنزی', endAt: '2027-01-30', packageOk: true });
    assert.deepEqual(parseBudget(200, { status: true, data: { ballance: '5,116,271', package: 'x', end_at: '1405/01/01', package_status: false } }), { balance: '5,116,271', package: 'x', endAt: '1405/01/01', packageOk: false });
    assert.throws(() => parseBudget(500, { message: 'boom' }), /پاسخ نامعتبر از پنل پیامک \(500\): boom/);
  });
});
