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
