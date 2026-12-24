import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generate } from '../asterisk/generator';

const cfg = () => ({
  exts: [], trunks: [], vqs: [], ivrs: [], snds: [], routes: [], oroutes: [],
  tgroups: [], tconds: [], holidays: [], rgroups: [], fmes: {}, blist: [],
  bset: { anon: false, action: 'hang' },
  booking: { enabled: true, fallback: 'vm' },
} as any);

describe('calls that reach phone booking are not missed', () => {
  const text = generate(cfg(), { hookUrl: 'http://127.0.0.1/h', hookSecret: 's', mohDir: '/tmp/moh' }).files['extensions.conf'];
  const i = text.indexOf('[cc-book]');
  const book = text.slice(i, text.indexOf('\n[', i + 1));

  it('marks the call served before the AGI runs (a hang-up mid-booking skips later lines)', () => {
    const served = book.indexOf('ExecIf($["${CC_ANSTS}"=""]?Set(CC_ANSTS=${CC_BOOKTS}))');
    assert.ok(served > 0);
    assert.ok(served < book.indexOf('AGI(agi://127.0.0.1:4573/booking)'));
  });

  it('only undoes it when booking is switched off', () => {
    assert.match(book, /ExecIf\(\$\["\$\{BOOK_RESULT\}"="disabled" & "\$\{CC_ANSTS\}"="\$\{CC_BOOKTS\}"\]\?Set\(CC_ANSTS=\)\)/);
    assert.doesNotMatch(book, /"\$\{BOOK_RESULT\}"!="error"[^\n]*Set\(CC_ANSTS/);
  });

  it('applies to the tracking line too', () => {
    const track = book.slice(book.indexOf('exten => track,1'));
    assert.ok(track.indexOf('Set(CC_ANSTS=${CC_BOOKTS})') < track.indexOf('AGI(agi://127.0.0.1:4573/track)'));
  });
});
