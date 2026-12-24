import React from 'react';
import { api } from './api.js';

/**
 * «فراموشی رمز عبور» in three steps: mobile number → SMS code → new password (and, when one number has several
 * accounts, which account). Sits in the right half of the login card.
 */

const fa = s => String(s ?? '').replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const latin = s => String(s || '').replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace(/[٠-٩]/g, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));
const onlyDigits = (s, n) => latin(s).replace(/\D/g, '').slice(0, n);

const C = { ink: '#0B2545', teal: '#0D5C63', mint: '#0A5C5B', soft: '#E3F2F1', line: '#DDE2EA', mute: '#5B6B82', bg: '#F8FAFC' };
const CSS = `
.fp-in{animation:fpIn .38s cubic-bezier(.2,.8,.2,1) both}
@keyframes fpIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes fpPop{0%{transform:scale(.6);opacity:0}70%{transform:scale(1.08)}100%{transform:scale(1);opacity:1}}
@keyframes fpShake{10%,90%{transform:translateX(-1px)}20%,80%{transform:translateX(2px)}30%,50%,70%{transform:translateX(-4px)}40%,60%{transform:translateX(4px)}}
@keyframes fpSpin{to{transform:rotate(360deg)}}
.fp-shake{animation:fpShake .45s both}
.fp-otp{width:100%;aspect-ratio:1/1.12;max-width:54px;border:1.5px solid ${C.line};border-radius:14px;background:${C.bg};text-align:center;font-size:22px;font-weight:800;color:${C.ink};outline:none;font-family:inherit;transition:border-color .15s,box-shadow .15s,background .15s}
.fp-otp:focus{border-color:${C.teal};background:#fff;box-shadow:0 0 0 4px rgba(13,92,99,.12)}
.fp-otp.on{border-color:#7FC8C0;background:#fff}
.fp-field{border:1.5px solid ${C.line};border-radius:14px;padding:13px 15px;font-size:15px;outline:none;width:100%;background:${C.bg};color:#16213A;font-family:inherit;transition:border-color .15s,box-shadow .15s,background .15s}
.fp-field:focus{border-color:${C.teal};background:#fff;box-shadow:0 0 0 4px rgba(13,92,99,.12)}
.fp-btn{border:none;background:linear-gradient(120deg,${C.ink},${C.teal});color:#fff;padding:14px 18px;border-radius:14px;font-size:14.5px;font-weight:800;font-family:inherit;cursor:pointer;box-shadow:0 14px 26px -16px rgba(11,37,69,.9);display:flex;align-items:center;justify-content:center;gap:10px;transition:transform .12s,opacity .15s}
.fp-btn:hover:not(:disabled){transform:translateY(-1px)}
.fp-btn:disabled{opacity:.5;cursor:default;box-shadow:none}
.fp-link{border:none;background:none;color:${C.mint};font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;padding:0}
.fp-link:disabled{color:#9AA7B8;cursor:default}
.fp-acc{display:flex;align-items:center;gap:12px;width:100%;text-align:right;border:1.5px solid ${C.line};background:#fff;border-radius:14px;padding:11px 13px;cursor:pointer;font-family:inherit;transition:border-color .15s,box-shadow .15s}
.fp-acc:hover{border-color:#9CCFC9}
.fp-acc.on{border-color:${C.teal};box-shadow:0 0 0 4px rgba(13,92,99,.1);background:#F4FBFA}
`;

const Spinner = () => <span style={{ width: 16, height: 16, borderRadius: '50%', border: '2.5px solid rgba(255,255,255,.35)', borderTopColor: '#fff', animation: 'fpSpin .7s linear infinite' }} />;
const Icon = ({ d, size = 18, color = 'currentColor', w = 2 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);
const I = {
  phone: <><rect x="6" y="2.5" width="12" height="19" rx="3" /><path d="M10.5 18.5h3" /></>,
  msg: <><path d="M4 5h16v11H8l-4 4z" /><path d="M8 10h.01M12 10h.01M16 10h.01" /></>,
  lock: <><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  eye: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><path d="M3 3l18 18" /><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7a10 10 0 0 0 5.4-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>,
  back: <path d="M9 6l6 6-6 6" />,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  refresh: <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5" />,
};

const STEPS = [
  { t: 'شماره موبایل', i: I.phone },
  { t: 'کد تأیید', i: I.msg },
  { t: 'رمز جدید', i: I.lock },
];

function Stepper({ step }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', marginBottom: 4 }}>
      {STEPS.map((s, i) => {
        const done = i < step, cur = i === step;
        return (
          <React.Fragment key={s.t}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7, width: 76, flexShrink: 0 }}>
              <span style={{
                width: 42, height: 42, borderRadius: 14, display: 'grid', placeItems: 'center', transition: 'all .3s',
                background: done ? C.teal : cur ? 'linear-gradient(140deg,#0B2545,#0D5C63)' : '#F1F4F8',
                color: done || cur ? '#fff' : '#9AA7B8',
                boxShadow: cur ? '0 10px 22px -10px rgba(13,92,99,.9), 0 0 0 5px rgba(13,92,99,.1)' : 'none',
              }}>
                <Icon d={done ? I.check : s.i} size={19} w={done ? 2.6 : 2} />
              </span>
              <span style={{ fontSize: 11.5, fontWeight: cur ? 800 : 600, color: cur ? C.ink : done ? C.mint : '#9AA7B8', whiteSpace: 'nowrap' }}>{s.t}</span>
            </div>
            {i < STEPS.length - 1 ? (
              <div style={{ flex: 1, height: 3, borderRadius: 3, background: '#E8ECF2', marginTop: 20, overflow: 'hidden' }}>
                <div style={{ height: '100%', width: i < step ? '100%' : '0%', background: `linear-gradient(90deg,${C.teal},#2BB3A3)`, transition: 'width .45s ease' }} />
              </div>
            ) : null}
          </React.Fragment>
        );
      })}
    </div>
  );
}

function strength(p) {
  if (!p) return { n: 0, t: '', c: '#E8ECF2' };
  let n = 0;
  if (p.length >= 6) n++;
  if (p.length >= 10) n++;
  if (/[a-z]/i.test(p) && /\d/.test(p)) n++;
  if (/[^a-z0-9]/i.test(p) || (/[a-z]/.test(p) && /[A-Z]/.test(p))) n++;
  if (p.length < 6) return { n: 1, t: 'خیلی کوتاه', c: '#E5484D' };
  return [null, { t: 'ضعیف', c: '#E5484D' }, { t: 'متوسط', c: '#F5A524' }, { t: 'خوب', c: '#2BB3A3' }, { t: 'عالی', c: C.teal }].map((x, i) => x && { n: i, ...x })[Math.max(1, n)];
}

function Otp({ value, onChange, onDone, bad }) {
  const refs = React.useRef([]);
  const cells = Array.from({ length: 6 }, (_, i) => value[i] || '');
  React.useEffect(() => { refs.current[Math.min(value.length, 5)]?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (v) => { onChange(v); if (v.length === 6) onDone && onDone(v); };
  const put = (i, raw) => {
    const d = onlyDigits(raw, 6);
    if (!d) return;
    if (d.length > 1) { // pasted or autofilled
      const v = (value.slice(0, i) + d).slice(0, 6);
      set(v);
      refs.current[Math.min(v.length, 5)]?.focus();
      return;
    }
    const arr = cells.slice(); arr[i] = d;
    const v = arr.join('').slice(0, 6);
    set(v);
    if (i < 5) refs.current[i + 1]?.focus();
  };
  const key = (i, e) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (cells[i]) { const arr = cells.slice(); arr[i] = ''; onChange(arr.join('')); }
      else if (i > 0) { const arr = cells.slice(); arr[i - 1] = ''; onChange(arr.join('')); refs.current[i - 1]?.focus(); }
    } else if (e.key === 'ArrowRight' && i > 0) refs.current[i - 1]?.focus();
    else if (e.key === 'ArrowLeft' && i < 5) refs.current[i + 1]?.focus();
  };
  return (
    <div className={bad ? 'fp-shake' : ''} dir="ltr" style={{ display: 'grid', gridTemplateColumns: 'repeat(6,1fr)', gap: 8, justifyItems: 'center' }}>
      {cells.map((c, i) => (
        <input key={i} ref={el => (refs.current[i] = el)} className={'fp-otp' + (c ? ' on' : '')} value={c ? fa(c) : ''}
          onChange={e => put(i, e.target.value)} onKeyDown={e => key(i, e)} onFocus={e => e.target.select()}
          inputMode="numeric" autoComplete={i === 0 ? 'one-time-code' : 'off'} aria-label={'رقم ' + fa(i + 1)}
          style={bad ? { borderColor: '#F5A3A3' } : undefined} />
      ))}
    </div>
  );
}

export default function ForgotPassword({ onBack }) {
  const [step, setStep] = React.useState(0);
  const [mobile, setMobile] = React.useState('');
  const [masked, setMasked] = React.useState('');
  const [cap, setCap] = React.useState(null);
  const [capCode, setCapCode] = React.useState('');
  const [otp, setOtp] = React.useState('');
  const [left, setLeft] = React.useState(0);
  const [expires, setExpires] = React.useState(0);
  const [ticket, setTicket] = React.useState('');
  const [accounts, setAccounts] = React.useState([]);
  const [pick, setPick] = React.useState('');
  const [pw, setPw] = React.useState('');
  const [pw2, setPw2] = React.useState('');
  const [show, setShow] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const [bad, setBad] = React.useState(false);
  const [done, setDone] = React.useState(null);

  const newCaptcha = React.useCallback(async () => {
    setCapCode('');
    try { setCap(await api('/auth/captcha')); } catch { setCap(null); }
  }, []);
  React.useEffect(() => { newCaptcha(); }, [newCaptcha]);
  React.useEffect(() => {
    if (step !== 1) return undefined;
    const t = setInterval(() => { setLeft(x => Math.max(0, x - 1)); setExpires(x => Math.max(0, x - 1)); }, 1000);
    return () => clearInterval(t);
  }, [step]);

  const fail = (e) => { setErr(e.message || String(e)); setBad(true); setTimeout(() => setBad(false), 500); };
  const m = onlyDigits(mobile, 11);
  const mobileOk = /^09\d{9}$/.test(m);

  const send = async (e) => {
    e && e.preventDefault();
    setBusy(true); setErr('');
    try {
      const r = await api('/auth/forgot', { mobile: m, captchaId: cap && cap.id, captcha: latin(capCode) });
      setMasked(r.mobile || m);
      setLeft(r.resend || 60); setExpires(r.ttl || 300);
      setOtp(''); setStep(1);
    } catch (e2) { fail(e2); newCaptcha(); } finally { setBusy(false); }
  };
  const resend = async () => {
    if (left > 0 || busy) return;
    // the captcha guards every send: go back to step 1 with the number kept
    setStep(0); setErr(''); newCaptcha();
  };
  const verify = async (code) => {
    const c = code || otp;
    if (c.length !== 6 || busy) return;
    setBusy(true); setErr('');
    try {
      const r = await api('/auth/forgot/verify', { mobile: m, code: c });
      setTicket(r.ticket); setAccounts(r.accounts || []);
      setPick((r.accounts || []).length === 1 ? r.accounts[0].id : '');
      setStep(2);
    } catch (e2) { fail(e2); setOtp(''); } finally { setBusy(false); }
  };
  const save = async (e) => {
    e && e.preventDefault();
    if (pw !== pw2) { fail(new Error('رمز جدید و تکرار آن یکی نیستند')); return; }
    setBusy(true); setErr('');
    try {
      const r = await api('/auth/reset', { ticket, userId: pick, password: pw });
      setDone(r); setStep(3);
    } catch (e2) { fail(e2); } finally { setBusy(false); }
  };

  const st = strength(pw);
  const pwOk = pw.length >= 6 && pw === pw2 && !!pick;
  const mmss = s => fa(String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'));

  const head = [
    ['فراموشی رمز عبور', 'شماره موبایلی را که در حساب شما ثبت شده وارد کنید تا کد تأیید برایتان پیامک شود.'],
    ['کد تأیید را وارد کنید', <>کد ۶ رقمی به شماره <b dir="ltr" style={{ color: C.ink, unicodeBidi: 'embed' }}>{fa(masked)}</b> پیامک شد.</>],
    ['رمز عبور جدید', accounts.length > 1 ? 'این شماره برای چند حساب ثبت شده؛ حساب را انتخاب کنید و رمز جدید بگذارید.' : 'رمزی بگذارید که به خاطر بسپارید و حداقل ۶ کاراکتر باشد.'],
  ];

  return (
    <div style={{ padding: '34px 38px', display: 'flex', flexDirection: 'column', gap: 18, minHeight: 520 }}>
      <style>{CSS}</style>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ display: 'inline-flex', fontSize: 11, fontWeight: 700, color: C.mint, background: C.soft, border: '1px solid #C7E6E3', padding: '3px 11px', borderRadius: 999 }}>بازیابی رمز</span>
        <button type="button" className="fp-link" onClick={() => onBack()} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <Icon d={I.back} size={15} w={2.4} /> بازگشت به ورود
        </button>
      </div>

      {step < 3 ? <Stepper step={step} /> : null}

      {step < 3 ? (
        <div key={'h' + step} className="fp-in">
          <div style={{ fontFamily: "'Noto Kufi Arabic',sans-serif", fontSize: 22, fontWeight: 800, color: C.ink, lineHeight: 1.6 }}>{head[step][0]}</div>
          <div style={{ fontSize: 12.8, color: C.mute, lineHeight: 1.9 }}>{head[step][1]}</div>
        </div>
      ) : null}

      {step === 0 ? (
        <form key="s0" className="fp-in" onSubmit={send} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, color: '#3A4A63', fontWeight: 700 }}>شماره موبایل
            <div style={{ position: 'relative' }}>
              <input className="fp-field" value={fa(m)} onChange={e => { setMobile(onlyDigits(e.target.value, 11)); setErr(''); }} autoFocus inputMode="tel" autoComplete="tel"
                placeholder="۰۹۱۲ ۱۲۳ ۴۵۶۷" dir="ltr" style={{ textAlign: 'left', paddingLeft: 46, fontSize: 18, letterSpacing: 2, fontWeight: 700 }} />
              <span style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: mobileOk ? C.teal : '#9AA7B8', display: 'grid' }}><Icon d={mobileOk ? I.check : I.phone} size={20} w={mobileOk ? 2.6 : 2} /></span>
            </div>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, color: '#3A4A63', fontWeight: 700 }}>کد امنیتی
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <input className="fp-field" value={fa(capCode)} onChange={e => setCapCode(onlyDigits(e.target.value, 5))} inputMode="numeric" autoComplete="off" placeholder="عدد تصویر" dir="ltr" style={{ textAlign: 'center', letterSpacing: 4, flex: '1 1 120px', minWidth: 0 }} />
              <div title="کد امنیتی" style={{ width: 152, height: 50, flexShrink: 0, borderRadius: 14, overflow: 'hidden', background: '#F7F9FC', border: '1.5px solid ' + C.line, display: 'grid', placeItems: 'center' }} dangerouslySetInnerHTML={{ __html: cap ? cap.svg : '' }} />
              <button type="button" onClick={newCaptcha} title="کد جدید" style={{ width: 44, height: 44, borderRadius: 13, border: '1.5px solid ' + C.line, background: '#fff', cursor: 'pointer', flexShrink: 0, display: 'grid', placeItems: 'center', color: '#3A4A63' }}><Icon d={I.refresh} size={16} /></button>
            </div>
          </label>
          {err ? <Err text={err} /> : null}
          <button className="fp-btn" disabled={busy || !mobileOk || capCode.length < 5}>{busy ? <><Spinner /> در حال ارسال کد…</> : 'ارسال کد تأیید'}</button>
        </form>
      ) : null}

      {step === 1 ? (
        <div key="s1" className="fp-in" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Otp value={otp} onChange={v => { setOtp(v); setErr(''); }} onDone={verify} bad={bad} />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5, color: C.mute, flexWrap: 'wrap', gap: 8 }}>
            <span>{expires > 0 ? <>اعتبار کد: <b style={{ color: expires < 60 ? '#B42318' : C.ink }}>{mmss(expires)}</b></> : <b style={{ color: '#B42318' }}>کد منقضی شد</b>}</span>
            {left > 0
              ? <span>ارسال دوباره تا <b style={{ color: C.ink }}>{mmss(left)}</b></span>
              : <button type="button" className="fp-link" onClick={resend}>ارسال دوباره کد</button>}
          </div>
          {err ? <Err text={err} /> : null}
          <button className="fp-btn" disabled={busy || otp.length !== 6} onClick={() => verify()}>{busy ? <><Spinner /> در حال بررسی…</> : 'تأیید کد'}</button>
          <button type="button" className="fp-link" onClick={() => { setStep(0); setErr(''); newCaptcha(); }} style={{ alignSelf: 'center' }}>شماره را اشتباه زده‌ام</button>
        </div>
      ) : null}

      {step === 2 ? (
        <form key="s2" className="fp-in" onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {accounts.length > 1 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {accounts.map(a => (
                <button type="button" key={a.id} className={'fp-acc' + (pick === a.id ? ' on' : '')} onClick={() => setPick(a.id)}>
                  <span style={{ width: 36, height: 36, borderRadius: 11, background: pick === a.id ? C.teal : '#EEF2F6', color: pick === a.id ? '#fff' : C.mute, display: 'grid', placeItems: 'center', flexShrink: 0 }}><Icon d={pick === a.id ? I.check : I.user} size={17} w={pick === a.id ? 2.6 : 2} /></span>
                  <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 800, color: C.ink }}>{a.name || a.username}</span>
                    <span style={{ fontSize: 11.5, color: C.mute }}><span dir="ltr">{a.username}</span>{a.tenant ? ' · ' + a.tenant : ''}</span>
                  </span>
                </button>
              ))}
            </div>
          ) : accounts[0] ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: '#F4FBFA', border: '1px solid #C7E6E3', borderRadius: 14, padding: '10px 13px' }}>
              <span style={{ width: 34, height: 34, borderRadius: 11, background: C.teal, color: '#fff', display: 'grid', placeItems: 'center' }}><Icon d={I.user} size={17} /></span>
              <span style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: 13.5, fontWeight: 800, color: C.ink }}>{accounts[0].name || accounts[0].username}</span>
                <span style={{ fontSize: 11.5, color: C.mute }}>نام کاربری: <span dir="ltr">{accounts[0].username}</span></span>
              </span>
            </div>
          ) : null}
          <label style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, color: '#3A4A63', fontWeight: 700 }}>رمز عبور جدید
            <div style={{ position: 'relative' }}>
              <input className="fp-field" type={show ? 'text' : 'password'} value={pw} onChange={e => { setPw(e.target.value); setErr(''); }} autoFocus autoComplete="new-password" dir="ltr" style={{ textAlign: 'left', paddingLeft: 46 }} />
              <button type="button" onClick={() => setShow(!show)} title={show ? 'پنهان کردن' : 'نمایش رمز'} style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'none', cursor: 'pointer', color: C.mute, display: 'grid', padding: 6 }}><Icon d={show ? I.eyeOff : I.eye} size={19} /></button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ flex: 1, display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 4 }}>
                {[1, 2, 3, 4].map(i => <span key={i} style={{ height: 5, borderRadius: 5, background: i <= st.n ? st.c : '#E8ECF2', transition: 'background .2s' }} />)}
              </div>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: st.c, minWidth: 54, textAlign: 'left' }}>{st.t}</span>
            </div>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, color: '#3A4A63', fontWeight: 700 }}>تکرار رمز جدید
            <div style={{ position: 'relative' }}>
              <input className="fp-field" type={show ? 'text' : 'password'} value={pw2} onChange={e => { setPw2(e.target.value); setErr(''); }} autoComplete="new-password" dir="ltr" style={{ textAlign: 'left', paddingLeft: 46, ...(pw2 && pw2 !== pw ? { borderColor: '#F5A3A3' } : {}) }} />
              {pw2 ? <span style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', display: 'grid', color: pw2 === pw ? C.teal : '#E5484D' }}><Icon d={pw2 === pw ? I.check : <path d="M6 6l12 12M18 6L6 18" />} size={18} w={2.6} /></span> : null}
            </div>
          </label>
          {err ? <Err text={err} /> : null}
          <button className="fp-btn" disabled={busy || !pwOk}>{busy ? <><Spinner /> در حال ذخیره…</> : 'ذخیره رمز جدید'}</button>
        </form>
      ) : null}

      {step === 3 ? (
        <div key="s3" className="fp-in" style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', gap: 14, padding: '20px 0' }}>
          <span style={{ width: 86, height: 86, borderRadius: 28, background: 'linear-gradient(140deg,#0D5C63,#2BB3A3)', color: '#fff', display: 'grid', placeItems: 'center', boxShadow: '0 20px 40px -18px rgba(13,92,99,.9), 0 0 0 10px rgba(43,179,163,.12)', animation: 'fpPop .5s cubic-bezier(.2,.8,.2,1) both' }}>
            <Icon d={I.check} size={42} w={2.8} />
          </span>
          <div style={{ fontFamily: "'Noto Kufi Arabic',sans-serif", fontSize: 22, fontWeight: 800, color: C.ink, lineHeight: 1.6 }}>رمز عبور عوض شد</div>
          <div style={{ fontSize: 13, color: C.mute, lineHeight: 1.9, maxWidth: 320 }}>
            حالا با نام کاربری <b dir="ltr" style={{ color: C.ink }}>{done && done.username}</b> و رمز جدید وارد شوید.
          </div>
          <button type="button" className="fp-btn" onClick={() => onBack(done)} style={{ width: '100%', maxWidth: 320, marginTop: 8 }}>ورود به سامانه</button>
        </div>
      ) : null}
    </div>
  );
}

function Err({ text }) {
  return (
    <div className="fp-in" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: '#FDEEEC', color: '#B42318', border: '1px solid #F5C2BD', borderRadius: 12, padding: '10px 12px', fontSize: 12.8, lineHeight: 1.8 }}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" style={{ flexShrink: 0, marginTop: 3 }}><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></svg>
      <span>{text}</span>
    </div>
  );
}
