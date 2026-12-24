import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { generate } from '../asterisk/generator';
import { expiredRecordingFiles, recordingKeepDays } from '../recording-retention';

const cfg = () => ({
  exts: [{ n: '1001', name: 'Test', sip: '1001', secret: 'x', rec: false }],
  trunks: [{ id: 't1', on: true, type: 'SIP', host: '1.2.3.4', name: 't' }], vqs: [], ivrs: [], snds: [], routes: [],
  oroutes: [{ id: 'o1', on: true, name: 'out', pats: '0X.', trunk: 't1' }],
  tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [],
  bset: { anon: false, action: 'hang' },
} as any);

const section = (text: string, name: string) => {
  const i = text.indexOf(`[${name}]`);
  assert.ok(i >= 0, `missing [${name}]`);
  const j = text.indexOf('\n[', i + 1);
  return text.slice(i, j < 0 ? undefined : j);
};

describe('every call is recorded from its start', () => {
  const text = generate(cfg(), { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp/moh' }).files['extensions.conf'];

  it('inbound calls start cc-recstart right after the hangup handler', () => {
    const s = section(text, 'cc-inbound');
    assert.ok(s.indexOf('Gosub(cc-recstart,s,1(in))') > s.indexOf('hangup_handler_push'));
    assert.ok(s.indexOf('Gosub(cc-recstart,s,1(in))') < s.indexOf('(route)'));
  });

  it('outbound and callback calls record too', () => {
    assert.match(section(text, 'cc-callback'), /Gosub\(cc-recstart,s,1\(out\)\)/);
    assert.match(text, /hangup_handler_push\)=cc-hangup,s,1\)\n same => n,Gosub\(cc-recstart,s,1\(out\)\)\n same => n\(dial\)/);
  });

  it('cc-recstart records once, with caller/operator tracks, and sets CC_REC', () => {
    const s = section(text, 'cc-recstart');
    assert.match(s, /GotoIf\(\$\["\$\{CC_REC\}"!=""\]\?done\)/);
    assert.match(s, /MixMonitor\(\$\{CC_RECF\},br\([^)]*-pt\.wav\)t\([^)]*-op\.wav\)\)/);
    assert.match(s, /n\(out\),MixMonitor\(\$\{CC_RECF\},br\([^)]*-op\.wav\)t\([^)]*-pt\.wav\)\)/);
    assert.match(s, /Set\(CC_REC=\$\{CC_RECF\}\)/);
  });

  it('answer hooks do not start a second recorder', () => {
    for (const name of ['cc-agent-answer', 'cc-callee-answer']) {
      const s = section(text, name);
      assert.ok(s.indexOf('MASTER_CHANNEL(CC_REC)}"!=""]?done') < s.indexOf('MixMonitor('), name);
    }
  });
});

describe('recording retention', () => {
  it('defaults to 7 days and ignores bad values', () => {
    assert.equal(recordingKeepDays(undefined), 7);
    assert.equal(recordingKeepDays('0'), 7);
    assert.equal(recordingKeepDays('abc'), 7);
    assert.equal(recordingKeepDays('14'), 14);
  });

  it('lists only files older than the cutoff in the recording folders', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-'));
    for (const d of ['cc', 'cc-vm', 'other']) fs.mkdirSync(path.join(root, d));
    const now = Date.now();
    const mk = (rel: string, ageDays: number) => {
      const f = path.join(root, rel);
      fs.writeFileSync(f, 'x');
      const t = new Date(now - ageDays * 86400e3);
      fs.utimesSync(f, t, t);
      return f;
    };
    const old = mk('cc/old.wav', 8);
    const oldVm = mk('cc-vm/old.wav', 30);
    mk('cc/new.wav', 2);
    mk('other/old.wav', 30);
    const got = expiredRecordingFiles(root, now - 7 * 86400e3).sort();
    assert.deepEqual(got, [old, oldVm].sort());
    fs.rmSync(root, { recursive: true, force: true });
  });
});
