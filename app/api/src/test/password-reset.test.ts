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
import { PasswordResetService, renderResetSms, maskMobile } from '../password-reset';

describe('reset SMS text', () => {
  it('fills the variables and always carries the code', () => {
    assert.equal(renderResetSms('کد: {code} ({minutes} دقیقه) {name}', { code: '123456', minutes: 5, name: 'سینا' }), 'کد: 123456 (5 دقیقه) سینا');
    assert.equal(renderResetSms('بدون کد', { code: '654321', minutes: 5 }), 'بدون کد\n654321');
    assert.match(renderResetSms('', { code: '111222', minutes: 5 }), /111222/);
    assert.equal(maskMobile('09121234567'), '0912•••4567');
  });
});

describe('forgot password by mobile, step by step', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  const setup = (users: any[], cfg: any = null) => {
    const sent: { url: string; body: any }[] = [];
    globalThis.fetch = (async (url: any, init: any) => { sent.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null }); return { ok: true, status: 202, json: async () => ({ status: true }) }; }) as any;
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

  it('texts a code, verifies it, then sets the chosen account\'s password', async () => {
    const { svc, sent, saved } = setup(users, { text: 'رمز یکبار مصرف شما {code}', template: '' });
    const r = await svc.request('۰۹۱۲۰۰۰۱۱۱۱', '1.1.1.1');
    assert.equal(r.mobile, '0912•••1111');
    const code = /(\d{6})/.exec(sent[0].body.body)![1];
    assert.match(sent[0].body.body, /^رمز یکبار مصرف شما \d{6}$/);
    await assert.rejects(svc.verify('09120001111', code === '000000' ? '111111' : '000000', '1.1.1.2'), /کد اشتباه است/);
    const v = await svc.verify('09120001111', code, '1.1.1.3');
    assert.deepEqual(v.accounts.map((a: any) => a.username), ['admin1', 'op1']);
    await assert.rejects(svc.confirm(v.ticket, '', 'secret1', '1.1.1.4'), /حساب را انتخاب کنید/);
    await assert.rejects(svc.confirm(v.ticket, 'u3', 'secret1', '1.1.1.5'), /حساب را انتخاب کنید/);
    const c = await svc.confirm(v.ticket, 'u2', 'secret1', '1.1.1.6');
    assert.equal(c.username, 'op1');
    assert.ok(saved.u2 && !saved.u1);
    // the ticket works once
    await assert.rejects(svc.confirm(v.ticket, 'u1', 'secret1', '1.1.1.7'), /از اول شروع کنید/);
  });

  it('an unknown number gets the same answer and no SMS', async () => {
    const { svc, sent } = setup(users);
    const r = await svc.request('09359999999', '2.2.2.2');
    assert.equal(r.ok, true);
    assert.equal(sent.length, 0);
  });

  it('uses the admin\'s SHSMS template when set', async () => {
    const { svc, sent } = setup(users, { text: '', template: 'reset-otp' });
    await svc.request('09120001111', '3.3.3.3');
    assert.match(sent[0].url, /\/sendms\?receptor=09120001111&template=reset-otp&param%5B0%5D=\d{6}$/);
  });
});
