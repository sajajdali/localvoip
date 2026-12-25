import React from 'react';
import { api } from './api.js';

/**
 * Platform admin, Settings → SMS: «پیامک‌های اشتراک» — payment success and the expiry reminders (a month, two weeks,
 * three days, the last day, after the end). SHSMS templates with params, like every other SMS; each goes once per cycle.
 */
const fa = s => String(s ?? '').replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const input = { border: '1px solid #E3E8EF', borderRadius: 10, padding: '8px 10px', fontSize: 13, outline: 'none', background: '#fff', color: '#16213A', fontFamily: 'inherit', width: '100%', boxSizing: 'border-box' };
const small = { background: '#fff', border: '1px solid #E3E8EF', borderRadius: 8, width: 30, height: 30, cursor: 'pointer', color: '#3A4A63', flexShrink: 0 };
const SAMPLE = { tenant: 'کلینیک بهتان', name: 'سینا رضایی', days: '3', date: '1405/10/14', plan: '۱ سال', amount: '500,000', ref: '182736', item: 'تمدید اشتراک', link: 'https://voip.s8n.ir' };
const STATE = {
  sent: ['ارسال شد', '#0A5C5B', '#E3F2F1'], waiting: ['در نوبت ارسال', '#1D4E89', '#E2ECFA'], retry: ['تلاش دوباره', '#8a5a00', '#fcf3e0'],
  'not-set': ['الگو تنظیم نشده', '#8a5a00', '#fcf3e0'], 'no-mobile': ['مدیر مرکز موبایل ندارد', '#b42318', '#fdeceb'],
  failed: ['ناموفق', '#b42318', '#fdeceb'], off: ['خاموش', '#5B6B82', '#EEF1F5'], ready: ['آماده', '#0A5C5B', '#E3F2F1'], sending: ['در حال ارسال', '#1D4E89', '#E2ECFA'],
};
const Chip = ({ s }) => { const [t, c, bg] = STATE[s] || [s, '#5B6B82', '#EEF1F5']; return <span style={{ fontSize: 11, fontWeight: 700, color: c, background: bg, borderRadius: 999, padding: '2px 9px', whiteSpace: 'nowrap' }}>{t}</span>; };

function Toggle({ on, onClick }) {
  return (
    <button type="button" onClick={onClick} style={{ width: 42, height: 24, borderRadius: 99, border: 'none', background: on ? '#0A5C5B' : '#C9D2DE', display: 'flex', justifyContent: on ? 'flex-end' : 'flex-start', alignItems: 'center', padding: 2, cursor: 'pointer', flexShrink: 0 }}>
      <span style={{ width: 20, height: 20, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.2)' }} />
    </button>
  );
}

function KindEditor({ k, t, vars, onChange, open, onOpen }) {
  const params = t.params || [];
  const set = p => onChange({ ...t, ...p });
  const put = (i, p) => set({ params: params.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const ready = t.on && !!t.template;
  return (
    <div style={{ border: '1px solid ' + (open ? '#C7D7EE' : '#E3E8EF'), borderRadius: 16, background: '#fff', overflow: 'hidden' }}>
      <div onClick={onOpen} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', cursor: 'pointer' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 14 }}>{k.title}</div>
          <div style={{ fontSize: 11.5, color: '#7A889C', marginTop: 1 }}>{k.hint}</div>
        </div>
        {t.template ? <span dir="ltr" style={{ fontSize: 11.5, color: '#1D4E89', background: '#E2ECFA', borderRadius: 8, padding: '3px 8px', fontWeight: 700 }}>{t.template}</span> : null}
        <Chip s={!t.on ? 'off' : ready ? 'ready' : 'not-set'} />
        <span onClick={e => e.stopPropagation()}><Toggle on={t.on} onClick={() => set({ on: !t.on })} /></span>
      </div>
      {open ? (
        <div style={{ borderTop: '1px dashed #E3E8EF', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10, background: '#FBFCFE' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#5B6B82', maxWidth: 380 }}>نام الگو در پنل SHSMS
            <input value={t.template} onChange={e => set({ template: e.target.value.replace(/[^\w.-]/g, '').slice(0, 60) })} dir="ltr" placeholder="دقیقاً مطابق نام الگو در پنل" style={{ ...input, textAlign: 'left' }} />
          </label>
          <div style={{ fontSize: 12.5, fontWeight: 800 }}>پارامترهای الگو <span style={{ fontSize: 11, color: '#7A889C', fontWeight: 500 }}>(همان %param1%، %param2% … در متن الگوی SHSMS)</span></div>
          {params.map((p, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '70px 130px 1fr auto', gap: 8, alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 800, color: '#1D4E89', background: '#E2ECFA', borderRadius: 8, padding: '5px 6px', textAlign: 'center', direction: 'ltr' }}>%param{i + 1}%</span>
              <select value={p.kind} onChange={e => put(i, { kind: e.target.value, v: e.target.value === 'var' ? 'tenant' : '' })} style={input}>
                <option value="var">از اطلاعات مرکز</option><option value="text">متن ثابت</option>
              </select>
              {p.kind === 'var'
                ? <select value={p.v} onChange={e => put(i, { v: e.target.value })} style={input}>{Object.entries(vars).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                : <input value={p.v} onChange={e => put(i, { v: e.target.value.slice(0, 100) })} placeholder="متن ثابت" style={input} />}
              <span style={{ display: 'flex', gap: 4 }}>
                {i > 0 ? <button type="button" title="بالاتر" style={small} onClick={() => { const a = [...params]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; set({ params: a }); }}>↑</button> : null}
                <button type="button" title="حذف" style={{ ...small, borderColor: '#f1c9c4', color: '#b42318' }} onClick={() => set({ params: params.filter((_, j) => j !== i) })}>✕</button>
              </span>
            </div>
          ))}
          {params.length < 10 ? <button type="button" onClick={() => set({ params: [...params, { kind: 'var', v: 'tenant' }] })} style={{ alignSelf: 'flex-start', border: '1px dashed #9FB3D1', background: '#fff', color: '#1D4E89', borderRadius: 10, padding: '6px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>+ افزودن پارامتر</button> : null}
          {params.length ? <div style={{ fontSize: 11.5, color: '#5B6B82', lineHeight: 1.9 }}>نمونه ارسال: {params.map((p, i) => <span key={i} style={{ marginInlineEnd: 10 }}><span dir="ltr" style={{ color: '#1D4E89', fontWeight: 700 }}>%param{fa(i + 1)}%</span> = «{p.kind === 'text' ? p.v || '…' : SAMPLE[p.v]}»</span>)}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

export default function SubscriptionSmsSettings({ toast }) {
  const [d, setD] = React.useState(null);
  const [cfg, setCfg] = React.useState(null);
  const [saved, setSaved] = React.useState('');
  const [open, setOpen] = React.useState('');
  const [busy, setBusy] = React.useState('');
  const [err, setErr] = React.useState('');
  const pick = r => { const c = {}; (r.kinds || []).forEach(k => { c[k.id] = r[k.id]; }); return c; };
  const load = React.useCallback(() => api('/subscription-sms').then(r => { setD(r); const c = pick(r); setCfg(c); setSaved(JSON.stringify(c)); }).catch(e => setErr(e.message)), []);
  React.useEffect(() => { load(); }, [load]);

  if (!d || !cfg) return <div style={{ background: '#fff', border: '1px solid #E3E8EF', borderRadius: 22, padding: '18px 20px', fontSize: 13, color: err ? '#b42318' : '#5B6B82' }}>{err || 'در حال بارگذاری پیامک‌های اشتراک…'}</div>;
  const dirty = JSON.stringify(cfg) !== saved;
  const save = async () => {
    setBusy('save'); setErr('');
    try { await api('/subscription-sms', cfg, 'PUT'); toast && toast('پیامک‌های اشتراک ذخیره شد'); await load(); } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const run = async () => {
    setBusy('run'); setErr('');
    try {
      const r = await api('/subscription-sms/run', {});
      const n = (r.results || []).filter(x => x.status === 'sent').length;
      toast && toast(n ? fa(n) + ' پیامک یادآوری ارسال شد' : 'پیامک تازه‌ای برای ارسال نبود');
      await load();
    } catch (e) { setErr(e.message); }
    setBusy('');
  };
  const kindTitle = id => ((d.kinds || []).find(k => k.id === id) || {}).title || id;

  return (
    <div style={{ background: '#fff', border: '1.5px solid #C7D7EE', borderRadius: 22, padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: 14, boxShadow: '0 14px 30px -26px rgba(11,37,69,.5)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <span style={{ width: 30, height: 30, borderRadius: 10, background: '#0B2545', color: '#fff', display: 'grid', placeItems: 'center' }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M5 3 2 6M19 3l3 3" /></svg>
        </span>
        <div style={{ flex: 1, minWidth: 200 }}>
          <div style={{ fontWeight: 800, fontSize: 15 }}>پیامک‌های اشتراک مستأجرها</div>
          <div style={{ fontSize: 11.5, color: '#5B6B82', marginTop: 2, lineHeight: 1.8 }}>به موبایل مدیر هر مرکز، با کلید SHSMS سامانه · هر پیامک در هر دوره‌ی اشتراک فقط یک بار · بین ساعت ۹ تا ۲۰ · فقط مدیر کل</div>
        </div>
      </div>
      <div style={{ fontSize: 12, color: '#3A4A63', background: '#F7F9FC', borderRadius: 12, padding: '10px 12px', lineHeight: 1.9 }}>
        هر تمدید (از پنل مدیر کل، با پرداخت یا رایگان) تاریخ پایان را جابه‌جا می‌کند و یادآوری‌های دوره‌ی قبل دیگر ارسال نمی‌شوند. فقط یادآوری مرحله‌ی فعلی می‌رود (مثلاً مرکزی که ۲ روز مانده، فقط «سه روز مانده» می‌گیرد). «یک ماه مانده» فقط برای طرح‌های بلندتر از یک ماه و «دو هفته مانده» برای طرح‌های بلندتر از دو هفته است.
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {(d.kinds || []).map(k => (
          <KindEditor key={k.id} k={k} t={cfg[k.id]} vars={d.vars || {}} open={open === k.id} onOpen={() => setOpen(open === k.id ? '' : k.id)} onChange={t => setCfg({ ...cfg, [k.id]: t })} />
        ))}
      </div>

      {err ? <div style={{ background: '#fdeceb', color: '#b42318', border: '1px solid #f5c2bd', borderRadius: 12, padding: '9px 12px', fontSize: 12.5 }}>{err}</div> : null}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        {dirty ? <button type="button" onClick={load} style={{ border: '1px solid #E3E8EF', background: '#fff', color: '#3A4A63', padding: '9px 16px', borderRadius: 12, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit' }}>برگرداندن</button> : null}
        <button type="button" onClick={save} disabled={!!busy || !dirty} style={{ border: 'none', background: '#0B2545', color: '#fff', padding: '9px 18px', borderRadius: 12, fontSize: 13, fontWeight: 700, cursor: busy || !dirty ? 'default' : 'pointer', opacity: busy || !dirty ? 0.5 : 1, fontFamily: 'inherit' }}>{busy === 'save' ? 'در حال ذخیره…' : 'ذخیره پیامک‌های اشتراک'}</button>
      </div>

      <div style={{ borderTop: '1px dashed #DDE3EC', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div style={{ fontWeight: 800, fontSize: 13.5, flex: 1 }}>یادآوری‌های امروز</div>
          <button type="button" onClick={run} disabled={!!busy || dirty} title={dirty ? 'اول تغییرات را ذخیره کنید' : ''} style={{ border: '1px solid #9FCFCC', background: '#E3F2F1', color: '#0A5C5B', padding: '7px 12px', borderRadius: 10, fontSize: 12.5, fontWeight: 700, cursor: busy || dirty ? 'default' : 'pointer', fontFamily: 'inherit', opacity: busy || dirty ? 0.6 : 1 }}>{busy === 'run' ? 'در حال بررسی…' : 'بررسی و ارسال همین حالا'}</button>
        </div>
        {!(d.due || []).length ? <div style={{ fontSize: 12.5, color: '#7A889C' }}>امروز هیچ مرکزی در بازه‌ی یادآوری نیست.</div> : null}
        {(d.due || []).map((x, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: '#F7F9FC', borderRadius: 10, padding: '7px 10px', fontSize: 12.5 }}>
            <b>{x.tenant}</b><span>{kindTitle(x.kind)}</span>
            <span style={{ color: '#7A889C' }}>پایان: {x.expiresAt ? new Date(x.expiresAt).toLocaleDateString('fa-IR') : '—'}</span>
            <span style={{ flex: 1 }} /><Chip s={x.state} />
          </div>
        ))}
        {(d.log || []).length ? (
          <>
            <div style={{ fontWeight: 800, fontSize: 13.5, marginTop: 6 }}>آخرین ارسال‌ها</div>
            {(d.log || []).slice(0, 12).map((x, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12, borderBottom: '1px solid #F0F3F7', padding: '5px 2px' }}>
                <span style={{ color: '#7A889C', minWidth: 110 }}>{new Date(x.at).toLocaleString('fa-IR')}</span>
                <b>{x.tenant}</b><span>{kindTitle(x.kind)}</span>
                <span dir="ltr" style={{ color: '#7A889C' }}>{x.phone}</span>
                <span style={{ flex: 1 }} />
                {x.error ? <span style={{ color: '#b42318', fontSize: 11 }}>{x.error}</span> : null}
                <Chip s={x.status} />
              </div>
            ))}
          </>
        ) : null}
      </div>
    </div>
  );
}
