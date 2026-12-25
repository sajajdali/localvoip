import React from 'react';
import { api } from './api.js';

/** Platform admin, in SMS settings: the text (or SHSMS template) of the «فراموشی کلمه عبور» code SMS. */
const fa = s => String(s ?? '').replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const field = { border: '1.5px solid #DDE2EA', borderRadius: 12, padding: '11px 13px', fontSize: 13.5, outline: 'none', width: '100%', background: '#F8FAFC', color: '#16213A', fontFamily: 'inherit' };

export default function ResetSmsSettings({ onClose, toast }) {
  const [d, setD] = React.useState(null);
  const [text, setText] = React.useState('');
  const [tpl, setTpl] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const ta = React.useRef(null);

  React.useEffect(() => {
    api('/auth/reset-sms').then(r => { setD(r); setText(r.text || ''); setTpl(r.template || ''); }).catch(e => setErr(e.message));
  }, []);

  const insert = (v) => {
    const el = ta.current; const tag = '{' + v + '}';
    if (!el) { setText(text + tag); return; }
    const a = el.selectionStart ?? text.length, b = el.selectionEnd ?? text.length;
    const next = text.slice(0, a) + tag + text.slice(b);
    setText(next);
    requestAnimationFrame(() => { el.focus(); el.selectionStart = el.selectionEnd = a + tag.length; });
  };
  const preview = (text || '').replace(/\{code\}/g, '۴۸۲۹۱۵').replace(/\{minutes\}/g, '۵').replace(/\{name\}/g, 'سینا رضایی');
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api('/auth/reset-sms', { text, template: tpl }, 'PUT');
      setText(r.text); setTpl(r.template || '');
      toast && toast('پیامک «فراموشی کلمه عبور» ذخیره شد');
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const vars = (d && d.vars) || { code: 'کد ۶ رقمی', minutes: 'مدت اعتبار (دقیقه)', name: 'نام کاربر' };
  const noCode = !tpl && !text.includes('{code}');

  return (
    <section style={{ background: '#fff', border: '1px solid #E3E8EF', borderRadius: 22, padding: 22, boxShadow: '0 18px 40px -30px rgba(11,37,69,.5)', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ width: 44, height: 44, borderRadius: 14, background: 'linear-gradient(140deg,#0B2545,#0D5C63)', color: '#fff', display: 'grid', placeItems: 'center' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></svg>
          </span>
          <div>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#0B2545' }}>فراموشی کلمه عبور</div>
            <div style={{ fontSize: 12, color: '#5B6B82', marginTop: 2 }}>متنی که هنگام «فراموشی رمز» با کد تأیید برای کاربر پیامک می‌شود (با کلید SHSMS سامانه)</div>
          </div>
        </div>
        {onClose ? <button type="button" onClick={onClose} style={{ border: '1px solid #E3E8EF', background: '#fff', borderRadius: 10, padding: '6px 12px', cursor: 'pointer', fontFamily: 'inherit', color: '#3A4A63', fontSize: 12.5 }}>بستن</button> : null}
      </div>

      {!d && !err ? <div style={{ fontSize: 13, color: '#5B6B82' }}>در حال بارگذاری…</div> : null}
      {d ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: 18 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12, color: '#3A4A63', fontWeight: 700 }}>متن پیامک
              <textarea ref={ta} value={text} onChange={e => setText(e.target.value.slice(0, 300))} rows={5} disabled={!!tpl} style={{ ...field, resize: 'vertical', lineHeight: 1.9, opacity: tpl ? 0.5 : 1, ...(noCode ? { borderColor: '#F5A3A3' } : {}) }} />
            </label>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11.5, color: '#5B6B82' }}>افزودن:</span>
              {Object.entries(vars).map(([k, label]) => (
                <button key={k} type="button" disabled={!!tpl} onClick={() => insert(k)} style={{ border: '1px solid #C7E6E3', background: '#E3F2F1', color: '#0A5C5B', borderRadius: 999, padding: '4px 11px', fontSize: 11.5, fontWeight: 700, cursor: tpl ? 'default' : 'pointer', fontFamily: 'inherit' }}>
                  {label} <span dir="ltr" style={{ opacity: 0.7 }}>{'{' + k + '}'}</span>
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: noCode ? '#B42318' : '#8A97A8' }}>
              <span>{noCode ? 'متن باید {code} را داشته باشد' : 'حتماً «لغو11» را برای پیامک‌های خدماتی نگه دارید'}</span>
              <span>{fa(text.length)} / ۳۰۰</span>
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 12, color: '#3A4A63', fontWeight: 700 }}>
              نام الگوی تأییدشده SHSMS (اختیاری)
              <input value={tpl} onChange={e => setTpl(e.target.value.replace(/[^\w.-]/g, '').slice(0, 60))} placeholder="مثلاً reset-password" dir="ltr" style={{ ...field, textAlign: 'left' }} />
              <span style={{ fontSize: 11.5, color: '#8A97A8', fontWeight: 500, lineHeight: 1.8 }}>اگر وارد شود، پیامک با این الگو فرستاده می‌شود و کد در param[0] قرار می‌گیرد (سریع‌تر و مطمئن‌تر از متن آزاد). خالی بماند تا متن بالا فرستاده شود.</span>
            </label>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span style={{ fontSize: 12, color: '#3A4A63', fontWeight: 700 }}>پیش‌نمایش روی گوشی</span>
            <div style={{ background: 'linear-gradient(180deg,#EEF2F7,#E6EBF2)', borderRadius: 26, padding: '18px 16px', border: '1px solid #DDE2EA', minHeight: 200 }}>
              <div style={{ fontSize: 11, color: '#8A97A8', textAlign: 'center', marginBottom: 10 }}>پیامک · همین الان</div>
              <div style={{ background: '#fff', borderRadius: '18px 18px 18px 6px', padding: '12px 14px', fontSize: 13.5, lineHeight: 2, color: '#16213A', whiteSpace: 'pre-wrap', boxShadow: '0 6px 16px -12px rgba(11,37,69,.5)', maxWidth: '92%' }}>
                {tpl ? <span style={{ color: '#5B6B82' }}>متن الگوی <b dir="ltr">{tpl}</b> در SHSMS، با کد <b>۴۸۲۹۱۵</b></span> : (preview || <span style={{ color: '#9AA7B8' }}>متن خالی است</span>)}
              </div>
            </div>
            {text !== d.defaultText && !tpl ? <button type="button" onClick={() => setText(d.defaultText)} style={{ alignSelf: 'flex-start', border: 'none', background: 'none', color: '#0A5C5B', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', padding: 0 }}>بازگرداندن متن پیش‌فرض</button> : null}
          </div>
        </div>
      ) : null}

      {err ? <div style={{ background: '#fdeceb', color: '#b42318', border: '1px solid #f5c2bd', borderRadius: 12, padding: '10px 12px', fontSize: 13 }}>{err}</div> : null}
      {d ? (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" onClick={save} disabled={busy || noCode} style={{ border: 'none', background: 'linear-gradient(120deg,#0B2545,#0D5C63)', color: '#fff', padding: '11px 22px', borderRadius: 12, fontSize: 13.5, fontWeight: 800, cursor: busy || noCode ? 'default' : 'pointer', opacity: busy || noCode ? 0.55 : 1, fontFamily: 'inherit' }}>{busy ? 'در حال ذخیره…' : 'ذخیره الگو'}</button>
        </div>
      ) : null}
    </section>
  );
}
