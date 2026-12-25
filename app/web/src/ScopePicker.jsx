import React from 'react';
import { api } from './api.js';

/**
 * Platform admin only: whose calls the lists show. By default the platform's own (its own trunks and the
 * numbers no tenant owns); pick a tenant to see that tenant's calls, bookings, surveys and voicemail.
 * Deliberately looks unlike the rest of the panel (violet, not navy/teal) so it is never mistaken for a tenant filter.
 */
const fa = s => String(s ?? '').replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const latin = s => String(s || '').replace(/[۰-۹]/g, c => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));
const CSS = `
@keyframes spIn{from{opacity:0;transform:translateY(-6px) scale(.98)}to{opacity:1;transform:none}}
@keyframes spSpin{to{transform:rotate(360deg)}}
@keyframes spPulse{0%,100%{opacity:.55;transform:scale(.92)}50%{opacity:1;transform:scale(1)}}
@keyframes spBar{0%{transform:translateX(120%)}100%{transform:translateX(-220%)}}
.sp-item{display:flex;align-items:center;gap:11px;width:100%;text-align:right;border:none;background:transparent;border-radius:12px;padding:10px 11px;cursor:pointer;font-family:inherit;color:#1E1B4B}
.sp-item:hover{background:#F3F0FF}
.sp-item.on{background:#EDE9FE}
.sp-q{width:100%;border:1.5px solid #DDD6FE;border-radius:12px;padding:11px 38px 11px 12px;font-size:13.5px;outline:none;font-family:inherit;background:#FAF9FF;color:#1E1B4B}
.sp-q:focus{border-color:#7C3AED;box-shadow:0 0 0 4px rgba(124,58,237,.12);background:#fff}
`;

const Svg = ({ d, s = 16, c = 'currentColor', w = 2 }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
const ICON = {
  shield: <><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z" /><path d="M9 12l2 2 4-4" /></>,
  building: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21v-3h4v3" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>,
  chev: <path d="M6 9l6 6 6-6" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
};

export function ScopeLoading({ name }) {
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 260, background: 'rgba(30,27,75,.28)', backdropFilter: 'blur(5px)', WebkitBackdropFilter: 'blur(5px)', display: 'grid', placeItems: 'center', direction: 'rtl', fontFamily: "'IRANSansX',Tahoma,sans-serif" }}>
      <style>{CSS}</style>
      <div style={{ background: '#fff', borderRadius: 26, padding: '28px 34px', minWidth: 300, boxShadow: '0 30px 80px -30px rgba(76,29,149,.6)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, animation: 'spIn .25s ease both' }}>
        <div style={{ position: 'relative', width: 72, height: 72 }}>
          <span style={{ position: 'absolute', inset: 0, borderRadius: '50%', border: '5px solid #EDE9FE' }} />
          <span style={{ position: 'absolute', inset: 0, borderRadius: '50%', border: '5px solid transparent', borderTopColor: '#7C3AED', borderRightColor: '#A78BFA', animation: 'spSpin .9s linear infinite' }} />
          <span style={{ position: 'absolute', inset: 14, borderRadius: 14, background: 'linear-gradient(140deg,#4C1D95,#7C3AED)', color: '#fff', display: 'grid', placeItems: 'center', animation: 'spPulse 1.4s ease-in-out infinite' }}><Svg d={name ? ICON.building : ICON.shield} s={20} /></span>
        </div>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#1E1B4B' }}>{name ? <>در حال آوردن تماس‌های «{name}»</> : 'در حال آوردن تماس‌های سامانه'}</div>
          <div style={{ fontSize: 12, color: '#6B6894', marginTop: 4 }}>لیست تماس‌ها، نوبت‌دهی، نظرسنجی و پیام صوتی</div>
        </div>
        <div style={{ width: 200, height: 5, borderRadius: 5, background: '#EDE9FE', overflow: 'hidden' }}>
          <div style={{ width: '45%', height: '100%', borderRadius: 5, background: 'linear-gradient(90deg,#A78BFA,#7C3AED)', animation: 'spBar 1.1s ease-in-out infinite' }} />
        </div>
      </div>
    </div>
  );
}

export default function ScopePicker({ value, name, onPick }) {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState('');
  const [list, setList] = React.useState(null);
  const [err, setErr] = React.useState('');
  const box = React.useRef(null);

  React.useEffect(() => {
    if (!open) return undefined;
    if (!list) api('/tenants/brief').then(setList).catch(e => setErr(e.message));
    const close = e => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = e => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const needle = latin(q.trim()).toLowerCase();
  const shown = (list || []).filter(t => !needle || (t.name || '').toLowerCase().includes(needle) || (t.slug || '').toLowerCase().includes(needle) || (t.dids || []).some(d => d.includes(needle)));
  const pick = (id, label) => { setOpen(false); setQ(''); if (id !== value) onPick(id, label); };
  const isTenant = !!value;

  return (
    <div dir="rtl" style={{ position: 'sticky', top: 0, zIndex: 72, fontFamily: "'IRANSansX',Tahoma,sans-serif", background: isTenant ? 'linear-gradient(90deg,#4C1D95,#6D28D9 55%,#7C3AED)' : 'linear-gradient(90deg,#1E1B4B,#312E81 60%,#4338CA)', color: '#fff', boxShadow: '0 10px 24px -16px rgba(30,27,75,.8)' }}>
      <style>{CSS}</style>
      <div style={{ maxWidth: 1400, margin: '0 auto', padding: '9px 18px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 10.5, fontWeight: 800, background: 'rgba(255,255,255,.14)', border: '1px solid rgba(255,255,255,.22)', borderRadius: 999, padding: '3px 10px', letterSpacing: '.2px' }}>
          <Svg d={ICON.shield} s={13} /> فقط مدیر کل
        </span>
        <span style={{ fontSize: 13, color: '#DDD6FE', fontWeight: 600 }}>نمایش تماس‌های:</span>

        <div ref={box} style={{ position: 'relative' }}>
          <button type="button" onClick={() => setOpen(!open)} style={{ display: 'inline-flex', alignItems: 'center', gap: 9, border: '1.5px solid rgba(255,255,255,.4)', background: '#fff', color: '#1E1B4B', borderRadius: 13, padding: '7px 12px 7px 10px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13.5, fontWeight: 800, boxShadow: '0 6px 16px -8px rgba(0,0,0,.5)' }}>
            <span style={{ width: 26, height: 26, borderRadius: 8, background: isTenant ? '#7C3AED' : '#312E81', color: '#fff', display: 'grid', placeItems: 'center' }}><Svg d={isTenant ? ICON.building : ICON.shield} s={14} /></span>
            {isTenant ? (name || 'مستأجر') : 'خود سامانه (ترانک‌های مدیر کل)'}
            <span style={{ display: 'grid', color: '#6D28D9', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }}><Svg d={ICON.chev} s={16} w={2.4} /></span>
          </button>

          {open ? (
            <div style={{ position: 'absolute', top: 'calc(100% + 8px)', right: 0, width: 'min(380px, calc(100vw - 32px))', background: '#fff', color: '#1E1B4B', borderRadius: 18, boxShadow: '0 30px 60px -20px rgba(30,27,75,.55)', border: '1px solid #E9E5FF', padding: 12, animation: 'spIn .18s ease both', zIndex: 5 }}>
              <div style={{ position: 'relative', marginBottom: 8 }}>
                <input className="sp-q" value={q} onChange={e => setQ(e.target.value)} autoFocus placeholder="جستجوی مستأجر با نام، نامک یا شماره…" />
                <span style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', color: '#8B5CF6', display: 'grid' }}><Svg d={ICON.search} s={17} /></span>
              </div>
              <button type="button" className={'sp-item' + (!value ? ' on' : '')} onClick={() => pick('', '')}>
                <span style={{ width: 34, height: 34, borderRadius: 11, background: '#312E81', color: '#fff', display: 'grid', placeItems: 'center', flexShrink: 0 }}><Svg d={ICON.shield} s={16} /></span>
                <span style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                  <span style={{ fontSize: 13.5, fontWeight: 800 }}>خود سامانه</span>
                  <span style={{ fontSize: 11.5, color: '#6B6894' }}>تماس‌های ترانک‌ها و شماره‌های مدیر کل</span>
                </span>
                {!value ? <span style={{ color: '#7C3AED', display: 'grid' }}><Svg d={ICON.check} s={17} w={2.6} /></span> : null}
              </button>
              <div style={{ height: 1, background: '#F1EEFF', margin: '6px 4px' }} />
              <div style={{ maxHeight: 320, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
                {err ? <div style={{ fontSize: 12.5, color: '#B42318', padding: 10 }}>{err}</div> : null}
                {!list && !err ? [1, 2, 3].map(i => <div key={i} style={{ height: 48, borderRadius: 12, background: 'linear-gradient(90deg,#F5F3FF,#EDE9FE,#F5F3FF)', backgroundSize: '200% 100%', animation: 'spPulse 1.2s ease-in-out infinite' }} />) : null}
                {list && !shown.length ? <div style={{ fontSize: 12.5, color: '#6B6894', padding: '14px 10px', textAlign: 'center' }}>مستأجری با «{q}» پیدا نشد</div> : null}
                {shown.map(t => (
                  <button type="button" key={t.id} className={'sp-item' + (value === t.id ? ' on' : '')} onClick={() => pick(t.id, t.name)}>
                    <span style={{ width: 34, height: 34, borderRadius: 11, background: value === t.id ? '#7C3AED' : '#F3F0FF', color: value === t.id ? '#fff' : '#6D28D9', display: 'grid', placeItems: 'center', flexShrink: 0 }}><Svg d={ICON.building} s={16} /></span>
                    <span style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                      <span style={{ fontSize: 13.5, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6 }}>
                        {t.name}
                        {!t.active ? <span style={{ fontSize: 10, fontWeight: 700, color: '#B42318', background: '#FDECEB', borderRadius: 999, padding: '1px 7px' }}>غیرفعال</span> : null}
                      </span>
                      <span style={{ fontSize: 11.5, color: '#6B6894', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} dir="ltr">{(t.dids || []).length ? (t.dids || []).map(fa).join(' · ') : t.slug}</span>
                    </span>
                    {value === t.id ? <span style={{ color: '#7C3AED', display: 'grid' }}><Svg d={ICON.check} s={17} w={2.6} /></span> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {isTenant ? (
          <button type="button" onClick={() => pick('', '')} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: 'none', background: 'rgba(255,255,255,.16)', color: '#fff', borderRadius: 10, padding: '7px 11px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12, fontWeight: 700 }}>
            <Svg d={ICON.x} s={13} w={2.4} /> بازگشت به تماس‌های سامانه
          </button>
        ) : null}
        <span style={{ marginInlineStart: 'auto', fontSize: 11.5, color: '#C4B5FD' }}>
          {isTenant ? 'لیست تماس‌ها، ورودی، پیگیری‌نشده، نوبت‌دهی، نظرسنجی و پیام صوتی همین مستأجر' : 'تماس‌های مستأجرها اینجا نیست؛ برای دیدنشان یک مستأجر انتخاب کنید'}
        </span>
      </div>
    </div>
  );
}
