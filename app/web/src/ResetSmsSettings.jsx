import React from 'react';
import { api } from './api.js';

/**
 * Platform admin, in Settings → SMS: the «فراموشی کلمه عبور» SMS. Like the other SMS templates, its text is
 * defined in SHSMS; here go the template's name and what fills each of its params.
 */
const fa = s => String(s ?? '').replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const input = { border: '1px solid #E3E8EF', borderRadius: 10, padding: '9px 11px', fontSize: 13, outline: 'none', background: '#fff', color: '#16213A', fontFamily: 'inherit', width: '100%' };
const small = { background: '#fff', border: '1px solid #E3E8EF', borderRadius: 8, width: 30, height: 30, cursor: 'pointer', color: '#3A4A63', flexShrink: 0 };
const SAMPLE = { code: '۴۸۲۹۱۵', minutes: '۵', name: 'سینا رضایی', username: 'sina' };

export default function ResetSmsSettings({ toast }) {
  const [vars, setVars] = React.useState(null);
  const [tpl, setTpl] = React.useState('');
  const [params, setParams] = React.useState([]);
  const [saved, setSaved] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');

  const load = React.useCallback(() => {
    setErr('');
    api('/auth/reset-sms').then(r => {
      setVars(r.vars || {}); setTpl(r.template || ''); setParams(r.params || []);
      setSaved(JSON.stringify({ t: r.template || '', p: r.params || [] }));
    }).catch(e => setErr(e.message));
  }, []);
  React.useEffect(() => { load(); }, [load]);

  const put = (i, p) => setParams(params.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const del = i => setParams(params.filter((x, k) => k !== i));
  const up = i => { if (!i) return; const a = [...params]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; setParams(a); };
  const hasCode = params.some(p => p.kind === 'var' && p.v === 'code');
  const dirty = JSON.stringify({ t: tpl, p: params }) !== saved;
  const ready = !!tpl && hasCode;

  const save = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api('/auth/reset-sms', { template: tpl, params }, 'PUT');
      setTpl(r.template); setParams(r.params);
      setSaved(JSON.stringify({ t: r.template, p: r.params }));
      toast && toast('پیامک «فراموشی کلمه عبور» ذخیره شد');
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  if (!vars) {
    return <div style={{ background: '#fff', border: '1px solid #E3E8EF', borderRadius: 22, padding: '18px 20px', fontSize: 13, color: err ? '#b42318' : '#5B6B82' }}>{err || 'در حال بارگذاری پیامک فراموشی کلمه عبور…'}</div>;
  }
  return (
    <div style={{ background: '#fff', border: '1.5px solid #C7D7EE', borderRadius: 22, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14, boxShadow: '0 14px 30px -26px rgba(11,37,69,.5)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ width: 30, height: 30, borderRadius: 10, background: '#0B2545', color: '#fff', display: 'grid', placeItems: 'center' }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" /></svg>
        </span>
        <div style={{ flex: 1, minWidth: 180 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>فراموشی کلمه عبور</div>
          <div style={{ fontSize: 11.5, color: '#5B6B82', marginTop: 2 }}>کد تأیید صفحه «فراموشی رمز عبور» با این الگو و کلید SHSMS سامانه پیامک می‌شود · فقط مدیر کل</div>
        </div>
        <span style={{ fontSize: 11, fontWeight: 700, borderRadius: 999, padding: '4px 10px', background: ready && !dirty ? '#E3F2F1' : '#fcf3e0', color: ready && !dirty ? '#0A5C5B' : '#8a5a00' }}>
          {!ready ? 'تنظیم نشده' : dirty ? 'ذخیره نشده' : 'فعال'}
        </span>
      </div>

      <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#5B6B82', maxWidth: 420 }}>نام الگو در پنل SHSMS
        <input value={tpl} onChange={e => setTpl(e.target.value.replace(/[^\w.-]/g, '').slice(0, 60))} placeholder="دقیقاً مطابق نام الگو در پنل" dir="ltr" style={{ ...input, textAlign: 'left' }} />
      </label>
      {!tpl ? <div style={{ fontSize: 12, color: '#8a5a00', background: '#fcf3e0', borderRadius: 10, padding: '7px 12px' }}>نام الگو وارد نشده؛ تا وارد کردن آن، صفحه «فراموشی رمز عبور» کد نمی‌فرستد. متن پیامک را در پنل SHSMS به‌عنوان الگو تعریف کنید.</div> : null}

      <div style={{ background: '#F7F9FC', borderRadius: 16, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ fontSize: 13, fontWeight: 800 }}>پارامترهای الگو <span style={{ fontSize: 11, color: '#7A889C', fontWeight: 500 }}>(همان %param1%، %param2% … در متن الگوی SHSMS)</span></div>
        {params.map((p, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '72px 150px 1fr auto', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#1D4E89', background: '#E2ECFA', borderRadius: 8, padding: '5px 6px', textAlign: 'center', direction: 'ltr' }}>%param{i + 1}%</span>
            <select value={p.kind} onChange={e => put(i, { kind: e.target.value, v: e.target.value === 'var' ? 'code' : '' })} style={input}>
              <option value="var">از اطلاعات بازیابی</option>
              <option value="text">متن ثابت</option>
            </select>
            {p.kind === 'var' ? (
              <select value={p.v} onChange={e => put(i, { v: e.target.value })} style={input}>
                {Object.entries(vars).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
            ) : (
              <input value={p.v} onChange={e => put(i, { v: e.target.value.slice(0, 100) })} placeholder="متن ثابت" style={input} />
            )}
            <span style={{ display: 'flex', gap: 4 }}>
              {i > 0 ? <button type="button" onClick={() => up(i)} title="بالاتر" style={small}>↑</button> : null}
              <button type="button" onClick={() => del(i)} title="حذف پارامتر" style={{ ...small, borderColor: '#f1c9c4', color: '#b42318' }}>✕</button>
            </span>
          </div>
        ))}
        {!params.length ? <div style={{ fontSize: 12, color: '#7A889C' }}>پارامتری تعریف نشده</div> : null}
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {params.length < 10 ? <button type="button" onClick={() => setParams([...params, { kind: 'var', v: hasCode ? 'minutes' : 'code' }])} style={{ border: '1px dashed #9FB3D1', background: '#fff', color: '#1D4E89', borderRadius: 10, padding: '7px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>+ افزودن پارامتر</button> : null}
          {!hasCode ? <span style={{ fontSize: 12, color: '#b42318' }}>یکی از پارامترها باید «کد تأیید ۶ رقمی» باشد</span> : null}
        </div>
        {params.length ? (
          <div style={{ fontSize: 11.5, color: '#5B6B82', lineHeight: 1.9, borderTop: '1px dashed #DDE3EC', paddingTop: 8 }}>
            نمونه ارسال: {params.map((p, i) => <span key={i} style={{ marginInlineEnd: 10 }}><span dir="ltr" style={{ color: '#1D4E89', fontWeight: 700 }}>%param{fa(i + 1)}%</span> = «{p.kind === 'text' ? (p.v || 'متن ثابت') : SAMPLE[p.v] || ''}»</span>)}
          </div>
        ) : null}
      </div>

      {err ? <div style={{ background: '#fdeceb', color: '#b42318', border: '1px solid #f5c2bd', borderRadius: 12, padding: '9px 12px', fontSize: 12.5 }}>{err}</div> : null}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        {dirty ? <button type="button" onClick={load} style={{ border: '1px solid #E3E8EF', background: '#fff', color: '#3A4A63', padding: '9px 16px', borderRadius: 12, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>برگرداندن</button> : null}
        <button type="button" onClick={save} disabled={busy || !ready || !dirty} style={{ border: 'none', background: '#0B2545', color: '#fff', padding: '9px 18px', borderRadius: 12, fontSize: 13, fontWeight: 700, cursor: busy || !ready || !dirty ? 'default' : 'pointer', opacity: busy || !ready || !dirty ? 0.5 : 1, fontFamily: 'inherit' }}>{busy ? 'در حال ذخیره…' : 'ذخیره پیامک فراموشی کلمه عبور'}</button>
      </div>
    </div>
  );
}
