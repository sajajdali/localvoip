import { strict as assert } from 'assert';
import { describe, it } from 'node:test';
import { callWhere, tenantWhere, viewScopeOf } from '../view-scope';

const admin: any = { id: 'a', role: 'admin', tenantId: null };
const tenantUser: any = { id: 't', role: 'admin', tenantId: 'tnA' };
const platformOp: any = { id: 'o', role: 'operator', tenantId: null };

describe('whose calls a list shows', () => {
  it('the platform admin sees its own calls unless it picks a tenant', () => {
    assert.deepEqual(viewScopeOf(admin, ''), { kind: 'platform' });
    assert.deepEqual(viewScopeOf(admin, 'platform'), { kind: 'platform' });
    assert.deepEqual(viewScopeOf(admin, 'tnBBB'), { kind: 'tenant', tenantId: 'tnBBB' });
    assert.deepEqual(viewScopeOf({ ...admin, impersonating: true, tenantId: 'tnC' }, 'tnBBB'), { kind: 'tenant', tenantId: 'tnC' });
  });
  it('nobody else can use the header', () => {
    assert.deepEqual(viewScopeOf(tenantUser, 'tnBBB'), { kind: 'tenant', tenantId: 'tnA' });
    assert.deepEqual(viewScopeOf(platformOp, 'tnBBB'), { kind: 'platform' });
    assert.deepEqual(viewScopeOf(admin, 'x"; drop'), { kind: 'platform' });
  });
  it('builds the filters', async () => {
    assert.deepEqual(tenantWhere({ kind: 'platform' }), { tenantId: null });
    assert.deepEqual(tenantWhere({ kind: 'tenant', tenantId: 'tnBBB' }), { tenantId: 'tnBBB' });
    const db: any = { didAssignment: { findMany: async ({ where }: any = {}) => (where ? [{ did: '31985985' }] : [{ did: '31985985' }, { did: '31985000' }]) } };
    assert.deepEqual(await callWhere(db, { kind: 'tenant', tenantId: 'tnBBB' }), { OR: [{ tenantId: 'tnBBB' }, { did: { in: ['31985985'] } }] });
    assert.deepEqual(await callWhere(db, { kind: 'platform' }), { AND: [{ tenantId: null }, { OR: [{ did: null }, { did: { notIn: ['31985985', '31985000'] } }] }] });
  });
});
