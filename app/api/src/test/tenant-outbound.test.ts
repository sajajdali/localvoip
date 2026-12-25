import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { generate } from '../asterisk/generator';
import { prefixEntityId, prefixTenantCollection } from '../tenant-scope';
import { autoOutboundId, isAutoOutbound, makeAutoOutbound, POOL_TRUNK_ID, TENANT_OUT_PATS } from '../tenant-outbound';

describe('tenant outbound auto rows', () => {
  it('builds a pool-trunk CLI row per DID', () => {
    const r = makeAutoOutbound('31985001');
    assert.equal(r.id, autoOutboundId('31985001'));
    assert.equal(r.trunk, POOL_TRUNK_ID);
    assert.equal(r.cli, '31985001');
    assert.equal(r.did, '31985001');
    assert.equal(r.auto, true);
    assert.equal(r.pats, TENANT_OUT_PATS);
    assert.ok(isAutoOutbound(r, '31985001'));
    assert.equal(isAutoOutbound({ id: 'manual', trunk: 't31985' }, '31985001'), false);
  });

  it('tenant UI identity is DID/CLI not shared pool trunk id', () => {
    // Product rule: tenants share POOL_TRUNK_ID on the wire, but panel copy must key off cli/did.
    const a = makeAutoOutbound('31985000');
    const b = makeAutoOutbound('31985003');
    assert.equal(a.trunk, b.trunk);
    assert.notEqual(a.cli, b.cli);
    assert.equal(String(a.cli || a.did), '31985000');
    assert.equal(String(b.cli || b.did), '31985003');
  });

  it('prefixes IVR opts destinations for tenant queues', () => {
    const ivrs = prefixTenantCollection('cmwt46nsg0002qmn1vekjxww1', 'ivrs', [{
      id: 'i1', name: 'منوی سینا', opts: [{ k: '1', dest: 'q:q1', label: 'پذیرش' }],
    }]);
    assert.equal(ivrs[0].id, prefixEntityId('cmwt46nsg0002qmn1vekjxww1', 'i1'));
    assert.equal(ivrs[0].opts[0].dest, 'q:' + prefixEntityId('cmwt46nsg0002qmn1vekjxww1', 'q1'));
  });
});

describe('dialplan tenant outbound isolation', () => {
  it('every tenant reaches its own outbound route, not just the first one listed', () => {
    const a = 'cmtendemotenant0001', b = 'cmxodsmcp0000rbhbordlv245';
    const cfg: any = {
      exts: [{ n: '201', name: 'a', sip: prefixEntityId(a, '201'), tenantId: a, secret: 'x' }, { n: '201', name: 'b', sip: prefixEntityId(b, '201'), tenantId: b, secret: 'y' }],
      trunks: [{ id: 't31985', on: true, host: '10.183.101.233', did: '31985001', type: 'SIP', codec: 'alaw' }, { id: 't21009062', on: true, host: '1.2.3.4', did: '21009062', type: 'SIP', codec: 'alaw' }],
      vqs: [], ivrs: [], snds: [], routes: [],
      oroutes: [
        { id: prefixEntityId(a, 'odid31985001'), on: true, pats: TENANT_OUT_PATS, trunk: 't31985', cli: '31985001', did: '31985001', auto: true, tenantId: a },
        { id: prefixEntityId(b, 'odid31985007'), on: true, pats: TENANT_OUT_PATS, trunk: 't31985', cli: '31985007', did: '31985007', auto: true, tenantId: b },
        { id: 'o4', name: 'platform', on: true, pats: '.', trunk: 't21009062' },
      ],
      tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [], bset: {}, didRoutes: [], prefagent: {},
    };
    const ext = generate(cfg, { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp' }).files['extensions.conf'];
    const block = (name: string) => { const i = ext.indexOf(`[${name}]`); assert.ok(i >= 0, name); const j = ext.indexOf('\n[', i + 1); return ext.slice(i, j < 0 ? undefined : j); };
    const rest = block('cc-internal-rest');
    // no tenant context is included directly (Asterisk would stop at the first one that matches)
    assert.doesNotMatch(rest, /include => cc-out-tout-/);
    assert.match(rest, /include => cc-out-tenants/);
    assert.ok(rest.indexOf('cc-out-tenants') < rest.indexOf('include => cc-out-o4'));
    const disp = block('cc-out-tenants');
    for (const t of [a, b]) assert.match(disp, new RegExp(`"\\$\\{CC_TENANT\\}"="${t}" & \\$\\{DIALPLAN_EXISTS\\(cc-out-tout-${t},\\$\\{EXTEN\\},1\\)\\}\\]\\?cc-out-tout-${t},\\$\\{EXTEN\\},1`));
    assert.match(disp, /DIALPLAN_EXISTS\(cc-out-platform,\$\{EXTEN\},1\)\}\?cc-out-platform/);
    assert.match(block('cc-out-platform'), /include => cc-out-o4/);
    // nothing in these contexts is entered by Gosub, so nothing may Return()
    for (const c of ['cc-out-tout-' + a, 'cc-out-tout-' + b, 'cc-out-o4']) assert.doesNotMatch(block(c), /Return\(\)/);
  });

  it('outside phones keep the transport they registered with (UDP or TCP); office phones stay on UDP', () => {
    const cfg: any = {
      exts: [{ n: '201', name: 'out', sip: 'tnx_201', secret: 'x'.repeat(16), remote: true }, { n: '202', name: 'in', sip: 'tnx_202', secret: 'y' }, { n: '203', name: 'web', sip: 'tnx_203', type: 'WebRTC', secret: 'z' }],
      trunks: [], vqs: [], ivrs: [], snds: [], routes: [], oroutes: [], tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [], bset: {}, didRoutes: [], prefagent: {},
    };
    const pj = generate(cfg, { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp' }).files['pjsip.conf'];
    const ep = (id: string) => pj.split('\n\n').find(b => b.startsWith(`[${id}]\ntype=endpoint`)) || '';
    assert.doesNotMatch(ep('tnx_201'), /transport=/);
    assert.match(ep('tnx_202'), /transport=transport-udp/);
    assert.match(ep('tnx_202'), /deny=0\.0\.0\.0/);
    assert.match(ep('tnx_203'), /transport=transport-wss/);
  });

  it('blocks platform trunks when CC_TENANT is set and uses tenant CLI AstDB', () => {
    const tid = 'cmwt46nsg0002qmn1vekjxww1';
    const sip = prefixEntityId(tid, '102');
    const qid = prefixEntityId(tid, 'q1');
    const cfg: any = {
      exts: [{ n: '102', name: 'پذیرش', sip, tenantId: tid, secret: 'x' }],
      trunks: [
        { id: 't31985', on: true, host: '10.183.101.233', did: '31985001', type: 'SIP', codec: 'alaw' },
        { id: 't21009062', on: true, host: '1.2.3.4', did: '21009062', type: 'SIP', codec: 'alaw' },
      ],
      vqs: [{ id: qid, name: 'پذیرش سینا', members: ['102'], tenantId: tid, prefRingSec: 40 }],
      ivrs: [], snds: [], routes: [],
      oroutes: [
        { id: prefixEntityId(tid, 'odid31985001'), name: 'خروجی 31985001', on: true, pats: TENANT_OUT_PATS, trunk: 't31985', cli: '31985001', did: '31985001', auto: true, tenantId: tid },
        { id: 'o4', name: 'platform catchall', on: true, pats: '.', trunk: 't21009062' },
      ],
      tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [], bset: {},
      didRoutes: [{ did: '31985001', tenantId: tid, dest: 'q:' + qid, name: 'سینا' }],
      prefagent: { ringSec: 40 },
    };
    const g = generate(cfg, { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp' });
    const ext = g.files['extensions.conf'];
    assert.match(ext, /GotoIf\(\$\["\$\{CC_TENANT\}"!=""\]\?skiptenant\)/);
    assert.match(ext, /ccoutcli/);
    assert.match(ext, /ccoutdid/);
    assert.match(ext, /trunk-t31985/);
    assert.equal(g.astdb.ccoutcli[tid], '31985001');
    assert.equal(g.astdb.ccoutdid[`${tid}_31985001`], '1');
    // preferred agent block still on tenant queue
    assert.match(ext, new RegExp('\\[cc-queue-' + qid + '\\]'));
    assert.match(ext, /Dial\(PJSIP\/\$\{CC_PREFEXT\},40/);
  });

  it('honors outCliByTenant when DID is in the allow-list', () => {
    const tid = 'cmwt46nsg0002qmn1vekjxww1';
    const cfg: any = {
      exts: [],
      trunks: [{ id: 't31985', on: true, host: '10.183.101.233', did: '31985001', type: 'SIP', codec: 'alaw' }],
      vqs: [], ivrs: [], snds: [], routes: [],
      oroutes: [
        { id: 'a', on: true, pats: TENANT_OUT_PATS, trunk: 't31985', cli: '31985000', did: '31985000', auto: true, tenantId: tid },
        { id: 'b', on: true, pats: TENANT_OUT_PATS, trunk: 't31985', cli: '31985001', did: '31985001', auto: true, tenantId: tid },
      ],
      tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [], bset: {},
      didRoutes: [
        { did: '31985000', tenantId: tid, dest: 'hang', name: 'A' },
        { did: '31985001', tenantId: tid, dest: 'hang', name: 'B' },
      ],
      outCliByTenant: { [tid]: '31985001' },
    };
    const g = generate(cfg, { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp' });
    assert.equal(g.astdb.ccoutcli[tid], '31985001');
    assert.match(g.files['pjsip.conf'], /send_pai=yes/);
    assert.doesNotMatch(g.files['pjsip.conf'], /\[trunk-t31985\][\s\S]*from_user=/);
  });
});
