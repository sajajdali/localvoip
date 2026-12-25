import React from 'react';
import { api } from './api.js';

/**
 * Platform admin: the tenants page. A filterable list (with each tenant's admin mobile) and an edit drawer
 * in tabs: details & login, subscription, numbers & users, features. Only what changed is saved.
 */
const fa = s => String(s ?? '').replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const en = s => String(s ?? '').replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const money = n => (Number(n) ? fa(Number(n).toLocaleString('en-US')) + ' تومان' : 'رایگان');
const normMobile = v => { const d = en(v).replace(/\D/g, ''); const m = d.replace(/^(0098|98)/, '0'); return /^9\d{9}$/.test(m) ? '0' + m : m; };
const DAY = 86400e3;

const C = { navy: '#0B2545', teal: '#0A5C5B', tealBg: '#E3F2F1', line: '#E3E8EF', soft: '#F7F9FC', mute: '#5B6B82', faint: '#8A97AB', red: '#b42318', redBg: '#fdeceb', amber: '#b54708', amberBg: '#fff4e5', blue: '#1D4E89', blueBg: '#E2ECFA' };
const inp = { border: '1px solid ' + C.line, borderRadius: 11, padding: '10px 12px', fontSize: 13.5, outline: 'none', background: '#fff', color: C.navy, fontFamily: 'inherit', width: '100%', boxSizing: 'border-box' };
const btn = (kind = 'ghost') => ({
  border: kind === 'ghost' ? '1px solid ' + C.line : 'none', background: kind === 'primary' ? C.navy : kind === 'teal' ? C.teal : kind === 'danger' ? C.redBg : '#fff',
  color: kind === 'primary' || kind === 'teal' ? '#fff' : kind === 'danger' ? C.red : '#3A4A63', padding: '9px 14px', borderRadius: 11, cursor: 'pointer',
  fontFamily: 'inherit', fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap',
});

function daysLeft(t) { return t.expiresAt ? Math.ceil((new Date(t.expiresAt).getTime() - Date.now()) / DAY) : null; }
function stateOf(t) {
  if (!t.active) return { id: 'disabled', label: 'غیرفعال', c: C.red, bg: C.redBg };
  if (t.adminLocked) return { id: 'locked', label: 'قفل مدیر', c: C.red, bg: C.redBg };
  const d = daysLeft(t);
  if (d !== null && d < 0) return { id: 'expired', label: 'منقضی', c: C.red, bg: C.redBg };
  if (d !== null && d <= 30) return { id: 'soon', label: 'نزدیک انقضا', c: C.amber, bg: C.amberBg };
  return { id: 'active', label: 'فعال', c: C.teal, bg: C.tealBg };
}
function expiryText(t) {
  const d = daysLeft(t);
  if (d === null) return 'بدون تاریخ انقضا';
  if (d < 0) return fa(-d) + ' روز از انقضا گذشته';
  if (d === 0) return 'امروز منقضی می‌شود';
  return fa(d) + ' روز مانده';
}
const faDate = d => (d ? new Date(d).toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' }) : '—');

function Field({ label, hint, children, wide }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, color: C.mute, fontWeight: 600, gridColumn: wide ? '1 / -1' : undefined }}>
      {label}{children}{hint ? <span style={{ fontSize: 11, color: C.faint, fontWeight: 500, lineHeight: 1.7 }}>{hint}</span> : null}
    </label>
  );
}
function Switch({ on, onClick, disabled }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} style={{ width: 44, height: 25, borderRadius: 99, border: 'none', background: on ? C.teal : '#C9D2DE', display: 'flex', justifyContent: on ? 'flex-end' : 'flex-start', alignItems: 'center', padding: 3, cursor: disabled ? 'default' : 'pointer', flexShrink: 0 }}>
      <span style={{ width: 19, height: 19, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.2)' }} />
    </button>
  );
}
function Avatar({ name, tone }) {
  const ch = String(name || '?').trim().slice(0, 1);
  return <span style={{ width: 40, height: 40, borderRadius: 13, background: tone || C.blueBg, color: C.blue, display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 17, flexShrink: 0 }}>{ch}</span>;
}
const Icon = ({ d, s = 16 }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
const I = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-5-5', phone: 'M7 3h10v18H7zM11 18h2', edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4', enter: 'M10 17l5-5-5-5M15 12H3M14 3h6v18h-6',
  x: 'M6 6l12 12M18 6L6 18', copy: 'M9 9h11v11H9zM5 15V4h11', plus: 'M12 5v14M5 12h14',
};

/* ───────────────────────── the edit / create drawer ───────────────────────── */

function formOf(t, d) {
  if (!t) {
    return {
      mode: 'create', name: '', slug: '', username: '', password: '', userName: '', mobile: '', note: '', planPeriod: '1m', priceToman: '500000',
      features: { ...((d && d.featureDefaults) || {}) }, defaultDest: '',
    };
  }
  return {
    mode: 'edit', id: t.id, name: t.name || '', slug: t.slug, note: t.note || '', defaultDest: t.defaultDest || '',
    username: t.adminUsername || '', password: '', mobile: t.mobile || '', userId: t.adminUserId,
    planPeriod: t.planPeriod || '1m', priceToman: String(t.priceToman || 0), active: !!t.active, adminLocked: !!t.adminLocked,
    features: { ...((d && d.featureDefaults) || {}), ...(t.features || {}) }, renew: '',
  };
}

function Drawer({ tenant, data, startTab, onClose, onSaved, toast, onAddDid, onEnter, reload }) {
  const [f, setF0] = React.useState(() => formOf(tenant, data));
  const base = React.useMemo(() => formOf(tenant, data), [tenant, data]);
  const [tab, setTab] = React.useState(startTab || 'info');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const [created, setCreated] = React.useState(null);
  const [dests, setDests] = React.useState(null);
  const [newUser, setNewUser] = React.useState({ username: '', password: '', phone: '' });
  const [userPhones, setUserPhones] = React.useState({});
  const setF = p => setF0(x => ({ ...x, ...p }));
  const edit = f.mode === 'edit';
  const labels = (data && data.featureLabels) || {};
  const periods = (data && data.planPeriods) || [];

  React.useEffect(() => {
    if (!edit) return;
    api('/tenants/' + tenant.id + '/dests').then(r => setDests(r.options || [])).catch(() => setDests([]));
  }, [edit, tenant && tenant.id]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => {
    const k = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const mobileOk = !f.mobile || /^09\d{9}$/.test(normMobile(f.mobile));
  const tenantDiff = () => {
    if (!edit) return {};
    const b = {};
    ['name', 'note', 'defaultDest', 'planPeriod'].forEach(k => { if (String(f[k] || '') !== String(base[k] || '')) b[k] = f[k]; });
    if (Number(f.priceToman || 0) !== Number(base.priceToman || 0)) b.priceToman = Number(f.priceToman || 0);
    if (f.active !== base.active) b.active = f.active;
    if (f.adminLocked !== base.adminLocked) b.locked = f.adminLocked;
    if (JSON.stringify(f.features) !== JSON.stringify(base.features)) b.features = f.features;
    if (f.renew) { b.renew = true; b.extend = f.renew === 'extend'; }
    return b;
  };
  const credDiff = () => {
    if (!edit) return {};
    const c = {};
    if (String(f.username || '').trim().toLowerCase() !== String(base.username || '').toLowerCase() && f.username) c.username = String(f.username).trim().toLowerCase();
    if (f.password) c.password = f.password;
    if (normMobile(f.mobile) !== normMobile(base.mobile)) c.phone = normMobile(f.mobile);
    return c;
  };
  const dirty = !edit || Object.keys(tenantDiff()).length > 0 || Object.keys(credDiff()).length > 0;

  const save = async () => {
    setErr('');
    if (!String(f.name || '').trim()) { setErr('نام مرکز را وارد کنید'); setTab('info'); return; }
    if (!mobileOk) { setErr('موبایل باید ۱۱ رقم و با ۰۹ شروع شود'); setTab('info'); return; }
    setBusy(true);
    try {
      if (!edit) {
        if (!f.username || !f.password) { setErr('نام کاربری و کلمه عبور مدیر مرکز را وارد کنید'); setBusy(false); return; }
        const r = await api('/tenants', {
          name: f.name.trim(), slug: f.slug || undefined, username: f.username.trim().toLowerCase(), password: f.password,
          userName: f.userName || f.name, phone: normMobile(f.mobile), features: f.features, planPeriod: f.planPeriod,
          priceToman: Number(f.priceToman || 0), note: f.note, defaultDest: '',
        });
        setCreated({ ...(r.login || {}), id: r.id, name: f.name });
        toast(r.message || 'مستأجر ساخته شد');
        reload();
      } else {
        const tb = tenantDiff(), cb = credDiff();
        if (Object.keys(tb).length) await api('/tenants/' + f.id, tb, 'PUT');
        if (Object.keys(cb).length) {
          if (!f.userId) throw new Error('این مستأجر کاربر مدیر ندارد؛ اول در «شماره‌ها و کاربران» یک کاربر بسازید');
          const cr = await api('/tenants/' + f.id + '/credentials', { userId: f.userId, ...cb }, 'PUT');
          if (cb.phone !== undefined && (cr.phone || '') !== cb.phone) throw new Error('موبایل ذخیره نشد؛ دوباره تلاش کنید');
          toast(cr.message || 'ذخیره شد');
        } else toast('تغییرات «' + f.name + '» ذخیره شد');
        onSaved();
      }
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  const act = async (fn, okMsg) => {
    setErr('');
    try { const r = await fn(); toast((r && r.message) || okMsg); reload(); } catch (e) { setErr(e.message); }
  };

  const tabs = edit
    ? [['info', 'مشخصات و ورود'], ['plan', 'اشتراک'], ['numbers', 'شماره‌ها و کاربران'], ['features', 'قابلیت‌ها']]
    : [['info', 'مشخصات و ورود'], ['plan', 'اشتراک'], ['features', 'قابلیت‌ها']];
  const st = edit ? stateOf(tenant) : null;
  const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12 };
  const card = { background: '#fff', border: '1px solid ' + C.line, borderRadius: 16, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 };

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 120, display: 'flex' }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'rgba(11,37,69,.38)', backdropFilter: 'blur(2px)', animation: 'tnFade .2s ease' }} />
      <aside style={{ position: 'relative', marginRight: 'auto', width: 'min(620px, 100%)', height: '100%', background: '#F3F6FA', boxShadow: '20px 0 60px -20px rgba(11,37,69,.45)', display: 'flex', flexDirection: 'column', animation: 'tnSlide .25s ease' }}>
        <div style={{ background: `linear-gradient(135deg,${C.navy},#123A66 55%,#0D5C63)`, color: '#fff', padding: '18px 20px 0' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Avatar name={f.name || 'م'} tone="rgba(255,255,255,.14)" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 11.5, color: '#9FE0D6', fontWeight: 700 }}>{edit ? 'ویرایش مستأجر' : 'مستأجر جدید'}</div>
              <div style={{ fontSize: 19, fontWeight: 800, fontFamily: "'Noto Kufi Arabic',sans-serif", whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.name || 'مرکز جدید'}</div>
              {edit ? <div style={{ fontSize: 11.5, color: '#C9D3E3', marginTop: 2 }}><span dir="ltr">/{tenant.slug}</span> · <span style={{ color: st.id === 'active' ? '#9FE0D6' : '#FFC9A8' }}>{st.label}</span> · {expiryText(tenant)}</div> : null}
            </div>
            {edit ? <button type="button" onClick={() => onEnter(tenant)} style={{ ...btn(), background: 'rgba(255,255,255,.12)', color: '#fff', border: '1px solid rgba(255,255,255,.25)' }}>ورود به پنل</button> : null}
            <button type="button" onClick={onClose} title="بستن" style={{ border: 'none', background: 'rgba(255,255,255,.12)', color: '#fff', width: 36, height: 36, borderRadius: 11, cursor: 'pointer', display: 'grid', placeItems: 'center' }}><Icon d={I.x} /></button>
          </div>
          {!created ? (
            <div style={{ display: 'flex', gap: 4, marginTop: 16, overflowX: 'auto' }}>
              {tabs.map(([id, l]) => (
                <button key={id} type="button" onClick={() => setTab(id)} style={{ border: 'none', background: tab === id ? '#F3F6FA' : 'transparent', color: tab === id ? C.navy : '#C9D3E3', padding: '10px 14px', borderRadius: '12px 12px 0 0', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 800, fontSize: 13, whiteSpace: 'nowrap' }}>{l}</button>
              ))}
            </div>
          ) : <div style={{ height: 14 }} />}
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {created ? (
            <div style={{ ...card, borderColor: '#9FCFCC', background: '#F3FAF9' }}>
              <div style={{ fontWeight: 800, fontSize: 16, color: C.teal }}>✓ مستأجر «{created.name}» ساخته شد</div>
              <div style={{ fontSize: 13, color: C.mute }}>اطلاعات ورود را برای مرکز بفرستید:</div>
              <div style={{ background: '#fff', borderRadius: 12, padding: '12px 14px', fontSize: 14, lineHeight: 2.1 }}>
                <div>آدرس: <b dir="ltr">{created.url}</b></div>
                <div>نام کاربری: <b dir="ltr">{created.username}</b></div>
                <div>کلمه عبور: <b dir="ltr">{created.password}</b></div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" style={btn('teal')} onClick={() => navigator.clipboard && navigator.clipboard.writeText(`آدرس: ${created.url}\nنام کاربری: ${created.username}\nکلمه عبور: ${created.password}`).then(() => toast('کپی شد'))}>کپی اطلاعات ورود</button>
                <button type="button" style={btn()} onClick={() => onAddDid({ tenantId: created.id, tenantName: created.name })}>افزودن شماره با کد shsms</button>
                <button type="button" style={btn()} onClick={onClose}>بستن</button>
              </div>
            </div>
          ) : null}

          {!created && tab === 'info' ? (
            <>
              <div style={card}>
                <div style={{ fontWeight: 800 }}>مشخصات مرکز</div>
                <div style={grid}>
                  <Field label="نام مرکز / سازمان"><input value={f.name} onChange={e => setF({ name: e.target.value })} style={inp} placeholder="مثلاً کلینیک بهتان" /></Field>
                  <Field label="شناسه انگلیسی" hint={edit ? 'بعد از ساخت تغییر نمی‌کند' : 'خالی بماند تا خودکار ساخته شود'}>
                    <input value={f.slug} onChange={e => setF({ slug: e.target.value })} disabled={edit} dir="ltr" style={{ ...inp, textAlign: 'left', background: edit ? C.soft : '#fff', color: edit ? C.faint : C.navy }} placeholder="clinic-1" />
                  </Field>
                  {edit ? (
                    <Field label="مقصد پیش‌فرض تماس ورودی" wide>
                      <select value={f.defaultDest} onChange={e => setF({ defaultDest: e.target.value })} style={inp}>
                        <option value="">— بدون مقصد —</option>
                        {dests && f.defaultDest && !dests.some(o => o.id === f.defaultDest) ? <option value={f.defaultDest}>فعلی: {f.defaultDest}</option> : null}
                        {['منوی تلفنی', 'صف', 'گروه زنگ', 'داخلی', 'عمومی'].map(g => {
                          const os = (dests || []).filter(o => o.group === g);
                          return os.length ? <optgroup key={g} label={g}>{os.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</optgroup> : null;
                        })}
                      </select>
                    </Field>
                  ) : null}
                  <Field label="یادداشت (فقط برای مدیر کل)" wide><input value={f.note} onChange={e => setF({ note: e.target.value })} style={inp} placeholder="مثلاً قرارداد سالانه، تماس با آقای …" /></Field>
                </div>
              </div>
              <div style={card}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div style={{ fontWeight: 800, flex: 1 }}>مدیر مرکز و ورود</div>
                  {edit && !f.userId ? <span style={{ fontSize: 11.5, color: C.amber, background: C.amberBg, borderRadius: 999, padding: '3px 10px', fontWeight: 700 }}>کاربر مدیر ندارد</span> : null}
                </div>
                <div style={grid}>
                  <Field label="موبایل مدیر" hint="برای فراموشی کلمه عبور و تماس با مرکز">
                    <input value={f.mobile} onChange={e => setF({ mobile: en(e.target.value).replace(/[^\d+]/g, '').slice(0, 14) })} dir="ltr" inputMode="tel" placeholder="09121234567"
                      style={{ ...inp, textAlign: 'left', fontSize: 15, fontWeight: 700, letterSpacing: 0.5, borderColor: mobileOk ? C.line : '#f1a7a0' }} />
                  </Field>
                  {!edit ? <Field label="نام نمایشی مدیر"><input value={f.userName} onChange={e => setF({ userName: e.target.value })} style={inp} placeholder={f.name || 'مدیر مرکز'} /></Field> : null}
                  <Field label="نام کاربری"><input value={f.username} onChange={e => setF({ username: e.target.value.replace(/\s/g, '') })} dir="ltr" style={{ ...inp, textAlign: 'left' }} placeholder="clinic1" /></Field>
                  <Field label={edit ? 'کلمه عبور جدید' : 'کلمه عبور'} hint={edit ? 'خالی بماند یعنی تغییر نکند' : 'حداقل ۶ کاراکتر'}>
                    <input type="text" autoComplete="new-password" value={f.password} onChange={e => setF({ password: e.target.value })} dir="ltr" style={{ ...inp, textAlign: 'left' }} placeholder={edit ? '••••••' : ''} />
                  </Field>
                </div>
                {!mobileOk ? <div style={{ fontSize: 12, color: C.red }}>موبایل باید ۱۱ رقم و با ۰۹ شروع شود</div> : null}
              </div>
              {edit ? (
                <div style={{ ...card, borderColor: '#f5c2c0' }}>
                  <div style={{ fontWeight: 800, color: C.red }}>عملیات حساس</div>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <div style={{ flex: 1, minWidth: 200, fontSize: 12.5, color: C.mute }}>حذف مستأجر همه کاربران، شماره‌ها و تنظیماتش را پاک می‌کند و برگشت‌پذیر نیست.</div>
                    <button type="button" style={btn('danger')} onClick={async () => {
                      if (!window.confirm('مستأجر «' + tenant.name + '» و همه کاربران، شماره‌ها و تنظیماتش حذف شود؟ این کار برگشت‌پذیر نیست.')) return;
                      try { await api('/tenants/' + tenant.id, null, 'DELETE'); toast('«' + tenant.name + '» حذف شد'); onSaved(); } catch (e) { setErr(e.message); }
                    }}>حذف مستأجر</button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          {!created && tab === 'plan' ? (
            <>
              <div style={card}>
                <div style={{ fontWeight: 800 }}>طرح اشتراک</div>
                <div style={grid}>
                  <Field label="مدت هر دوره">
                    <select value={f.planPeriod} onChange={e => setF({ planPeriod: e.target.value })} style={inp}>{periods.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
                  </Field>
                  <Field label="مبلغ هر دوره (تومان)" hint={Number(f.priceToman) ? money(f.priceToman) : 'صفر = رایگان؛ مرکز بعد از پایان اشتراک خودش رایگان تمدید می‌کند'}>
                    <input value={fa(Number(f.priceToman || 0).toLocaleString('en-US'))} onChange={e => setF({ priceToman: en(e.target.value).replace(/\D/g, '').slice(0, 10) || '0' })} dir="ltr" style={{ ...inp, textAlign: 'left', fontWeight: 700 }} />
                  </Field>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {[0, 500000, 1000000, 3000000, 5000000].map(v => (
                    <button key={v} type="button" onClick={() => setF({ priceToman: String(v) })} style={{ border: '1px solid ' + (Number(f.priceToman) === v ? C.teal : C.line), background: Number(f.priceToman) === v ? C.tealBg : '#fff', color: Number(f.priceToman) === v ? C.teal : '#3A4A63', borderRadius: 999, padding: '5px 12px', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700 }}>{v ? money(v) : 'رایگان'}</button>
                  ))}
                </div>
              </div>
              {edit ? (
                <>
                  <div style={card}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                      <div style={{ fontWeight: 800, flex: 1 }}>انقضا</div>
                      <span style={{ fontSize: 12, fontWeight: 700, color: stateOf(tenant).c, background: stateOf(tenant).bg, borderRadius: 999, padding: '3px 10px' }}>{expiryText(tenant)}</span>
                    </div>
                    <div style={{ fontSize: 14 }}>پایان فعلی: <b>{faDate(tenant.expiresAt)}</b></div>
                    <div style={{ display: 'grid', gap: 8 }}>
                      {[['', 'تاریخ انقضا تغییر نکند'], ['now', 'تمدید یک دوره از امروز'], ['extend', 'افزودن یک دوره به انقضای فعلی']].map(([v, l]) => (
                        <button key={v} type="button" onClick={() => setF({ renew: v })} style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1.5px solid ' + (f.renew === v ? C.teal : C.line), background: f.renew === v ? '#F3FAF9' : '#fff', borderRadius: 12, padding: '10px 12px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13, color: C.navy, textAlign: 'right' }}>
                          <span style={{ width: 16, height: 16, borderRadius: '50%', border: '2px solid ' + (f.renew === v ? C.teal : '#C9D2DE'), background: f.renew === v ? `radial-gradient(${C.teal} 45%, #fff 50%)` : '#fff', flexShrink: 0 }} />
                          {l}
                        </button>
                      ))}
                    </div>
                    <div style={{ fontSize: 11.5, color: C.faint }}>تمدید دستی بدون پرداخت ثبت می‌شود و قفل انقضا را باز می‌کند.</div>
                  </div>
                  <div style={card}>
                    <div style={{ fontWeight: 800 }}>دسترسی</div>
                    {[
                      ['active', 'مستأجر فعال باشد', 'غیرفعال یعنی هیچ کاربری از این مرکز وارد نمی‌شود و پرداخت هم ندارد.'],
                      ['adminLocked', 'قفل دستی مدیر کل', 'تا وقتی قفل است، با پرداخت یا تمدید رایگان هم باز نمی‌شود.'],
                    ].map(([k, l, h]) => (
                      <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <div style={{ flex: 1 }}><div style={{ fontWeight: 700, fontSize: 13.5 }}>{l}</div><div style={{ fontSize: 11.5, color: C.faint, marginTop: 2 }}>{h}</div></div>
                        <Switch on={!!f[k]} onClick={() => setF({ [k]: !f[k] })} />
                      </div>
                    ))}
                  </div>
                </>
              ) : null}
            </>
          ) : null}

          {!created && tab === 'numbers' && edit ? (
            <>
              <div style={card}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div style={{ fontWeight: 800, flex: 1 }}>شماره‌های تلفن (DID)</div>
                  <button type="button" style={btn('teal')} onClick={() => onAddDid({ tenantId: tenant.id, tenantName: tenant.name })}>+ افزودن با کد shsms</button>
                </div>
                {!(tenant.dids || []).length ? <div style={{ fontSize: 13, color: C.faint, background: C.soft, borderRadius: 12, padding: 14, textAlign: 'center' }}>هنوز شماره‌ای به این مرکز داده نشده</div> : null}
                {(tenant.dids || []).map(x => (
                  <div key={x.did} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: C.soft, borderRadius: 12, padding: '10px 12px' }}>
                    <span dir="ltr" style={{ fontWeight: 800, fontSize: 16, letterSpacing: 0.6, minWidth: 96 }}>{x.did}</span>
                    <select value={x.userId || ''} onChange={e => act(() => api('/tenants/' + tenant.id + '/dids/' + x.did + '/user', { userId: e.target.value || null }, 'PUT'), 'کاربر شماره ذخیره شد')} style={{ ...inp, width: 'auto', flex: 1, minWidth: 150, padding: '8px 10px', fontSize: 12.5 }}>
                      <option value="">بدون کاربر اختصاصی</option>
                      {(tenant.users || []).map(u => <option key={u.id} value={u.id}>{u.username}{u.name ? ' · ' + u.name : ''}</option>)}
                    </select>
                    <button type="button" style={{ ...btn('danger'), padding: '8px 12px' }} onClick={() => { if (window.confirm('شماره ' + x.did + ' از «' + tenant.name + '» آزاد شود؟')) act(() => api('/tenants/' + tenant.id + '/dids/' + x.did, null, 'DELETE'), 'شماره آزاد شد'); }}>آزاد کردن</button>
                  </div>
                ))}
              </div>
              <div style={card}>
                <div style={{ fontWeight: 800 }}>کاربران مرکز</div>
                {(tenant.users || []).map(u => {
                  const ph = userPhones[u.id] ?? u.phone ?? '';
                  const changed = normMobile(ph) !== normMobile(u.phone || '');
                  return (
                    <div key={u.id} style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: C.soft, borderRadius: 12, padding: '10px 12px' }}>
                      <div style={{ flex: 1, minWidth: 140 }}>
                        <div style={{ fontWeight: 800, fontSize: 13.5 }} dir="ltr">{u.username}</div>
                        <div style={{ fontSize: 11.5, color: C.faint }}>{u.name || '—'} · {u.role === 'admin' ? 'مدیر' : u.role}{u.active ? '' : ' · غیرفعال'}</div>
                      </div>
                      <input value={ph} onChange={e => setUserPhones({ ...userPhones, [u.id]: en(e.target.value).replace(/[^\d+]/g, '').slice(0, 14) })} dir="ltr" placeholder="موبایل 09…" style={{ ...inp, width: 150, padding: '8px 10px', textAlign: 'left' }} />
                      {changed ? <button type="button" style={{ ...btn('primary'), padding: '8px 12px' }} onClick={() => {
                        const m = normMobile(ph);
                        if (m && !/^09\d{9}$/.test(m)) { setErr('موبایل باید ۱۱ رقم و با ۰۹ شروع شود'); return; }
                        act(async () => { const r = await api('/tenants/' + tenant.id + '/credentials', { userId: u.id, phone: m }, 'PUT'); setUserPhones(p => { const x = { ...p }; delete x[u.id]; return x; }); return r; }, 'موبایل ذخیره شد');
                      }}>ذخیره موبایل</button> : null}
                    </div>
                  );
                })}
                <div style={{ borderTop: '1px dashed ' + C.line, paddingTop: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 8, alignItems: 'end' }}>
                  <Field label="نام کاربری"><input value={newUser.username} onChange={e => setNewUser({ ...newUser, username: e.target.value.replace(/\s/g, '') })} dir="ltr" style={{ ...inp, textAlign: 'left' }} /></Field>
                  <Field label="کلمه عبور"><input value={newUser.password} onChange={e => setNewUser({ ...newUser, password: e.target.value })} dir="ltr" style={{ ...inp, textAlign: 'left' }} /></Field>
                  <button type="button" style={btn('primary')} onClick={() => act(async () => {
                    const r = await api('/tenants/' + tenant.id + '/users', { username: newUser.username, password: newUser.password, name: tenant.name, role: 'admin' });
                    setNewUser({ username: '', password: '', phone: '' }); return r;
                  }, 'کاربر مدیر ساخته شد')}>+ افزودن کاربر مدیر</button>
                </div>
              </div>
            </>
          ) : null}

          {!created && tab === 'features' ? (
            <div style={card}>
              <div style={{ fontWeight: 800 }}>قابلیت‌های پنل این مرکز</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 8 }}>
                {Object.keys(labels).map(k => {
                  const on = f.features[k] !== false;
                  return (
                    <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 10, background: on ? '#F3FAF9' : C.soft, border: '1px solid ' + (on ? '#C7E6E3' : C.line), borderRadius: 12, padding: '10px 12px' }}>
                      <div style={{ flex: 1, fontWeight: 700, fontSize: 13.5, color: on ? C.navy : C.faint }}>{labels[k]}</div>
                      <Switch on={on} onClick={() => setF({ features: { ...f.features, [k]: !on } })} />
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
        </div>

        {!created ? (
          <div style={{ borderTop: '1px solid ' + C.line, background: '#fff', padding: '12px 18px', display: 'flex', gap: 8, alignItems: 'center' }}>
            <div style={{ flex: 1, fontSize: 12.5, color: err ? C.red : C.faint }}>{err || (edit ? (dirty ? 'تغییرات ذخیره نشده دارید' : 'تغییری نداده‌اید') : 'بعد از ساخت، شماره را با کد shsms اضافه کنید')}</div>
            <button type="button" style={btn()} onClick={onClose}>انصراف</button>
            <button type="button" disabled={busy || !dirty} onClick={save} style={{ ...btn('primary'), opacity: busy || !dirty ? 0.5 : 1, cursor: busy || !dirty ? 'default' : 'pointer', padding: '10px 20px' }}>{busy ? 'در حال ذخیره…' : edit ? 'ذخیره تغییرات' : 'ساخت مستأجر'}</button>
          </div>
        ) : null}
      </aside>
    </div>
  );
}

/* ───────────────────────── the page ───────────────────────── */

const STATUS_FILTERS = [['all', 'همه'], ['active', 'فعال'], ['soon', 'نزدیک انقضا'], ['expired', 'منقضی'], ['locked', 'قفل'], ['disabled', 'غیرفعال'], ['nomobile', 'بدون موبایل']];

export default function TenantsAdmin({ data, reload, toast, onEnter, onAddDid, onBack, onGo }) {
  const [q, setQ] = React.useState('');
  const [status, setStatus] = React.useState('all');
  const [plan, setPlan] = React.useState('');
  const [price, setPrice] = React.useState('');
  const [sort, setSort] = React.useState('expiresAsc');
  const [open, setOpen] = React.useState(null); // { id, tab } | { create: true }

  const tenants = (data && data.tenants) || [];
  const counts = React.useMemo(() => {
    const c = { all: tenants.length, active: 0, soon: 0, expired: 0, locked: 0, disabled: 0, nomobile: 0 };
    tenants.forEach(t => { c[stateOf(t).id] += 1; if (!t.mobile) c.nomobile += 1; });
    return c;
  }, [tenants]);
  const rows = React.useMemo(() => {
    const k = en(q).trim().toLowerCase();
    const kd = k.replace(/\D/g, '');
    let r = tenants.filter(t => {
      if (status === 'nomobile' ? !!t.mobile : status !== 'all' && stateOf(t).id !== status) return false;
      if (plan && (t.planPeriod || '1m') !== plan) return false;
      if (price === 'free' && Number(t.priceToman)) return false;
      if (price === 'paid' && !Number(t.priceToman)) return false;
      if (!k) return true;
      const hay = [t.name, t.slug, t.adminUsername, t.adminName, t.note, ...(t.users || []).map(u => u.username)].join(' ').toLowerCase();
      if (hay.includes(k)) return true;
      if (kd.length >= 3) {
        const nums = [t.mobile, ...(t.users || []).map(u => u.phone), ...(t.dids || []).map(x => x.did)].map(x => String(x || ''));
        return nums.some(n => n.includes(kd) || n.includes(kd.replace(/^0/, '')));
      }
      return false;
    });
    const exp = t => (t.expiresAt ? new Date(t.expiresAt).getTime() : Infinity);
    const by = {
      expiresAsc: (a, b) => exp(a) - exp(b), expiresDesc: (a, b) => exp(b) - exp(a), nameAsc: (a, b) => String(a.name).localeCompare(String(b.name), 'fa'),
      callsDesc: (a, b) => (b.callCount || 0) - (a.callCount || 0), apptDesc: (a, b) => (b.appointmentCount || 0) - (a.appointmentCount || 0),
      newest: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
    };
    return [...r].sort(by[sort] || by.expiresAsc);
  }, [tenants, q, status, plan, price, sort]);
  const filtering = q || status !== 'all' || plan || price;
  const current = open && open.id ? tenants.find(t => t.id === open.id) : null;
  const periods = (data && data.planPeriods) || [];
  const copy = (txt, label) => navigator.clipboard && navigator.clipboard.writeText(txt).then(() => toast(label + ' کپی شد'));

  if (!data) {
    return (
      <div dir="rtl" style={{ padding: 40, display: 'grid', gap: 12, maxWidth: 1200, margin: '0 auto' }}>
        {[0, 1, 2, 3].map(i => <div key={i} style={{ height: 74, borderRadius: 16, background: 'linear-gradient(90deg,#EEF1F5,#F7F9FC,#EEF1F5)', backgroundSize: '200% 100%', animation: 'tnShimmer 1.2s infinite' }} />)}
      </div>
    );
  }

  return (
    <div dir="rtl" style={{ minHeight: '100vh', background: '#F3F6FA', padding: '20px 18px 60px', fontFamily: 'IRANSansX, Tahoma, sans-serif', color: C.navy }}>
      <style>{`
        @keyframes tnFade{from{opacity:0}to{opacity:1}}
        @keyframes tnSlide{from{transform:translateX(-40px);opacity:.4}to{transform:none;opacity:1}}
        @keyframes tnShimmer{0%{background-position:200% 0}100%{background-position:-200% 0}}
        .tn-row{display:grid;grid-template-columns:minmax(170px,1.5fr) minmax(120px,1fr) minmax(110px,1fr) minmax(120px,1fr) 80px auto;gap:14px;align-items:center}
        .tn-row>*{min-width:0}
        .tn-row:hover{box-shadow:0 10px 26px -18px rgba(11,37,69,.45);border-color:#C7D7EE !important}
        .tn-head{display:grid;grid-template-columns:minmax(170px,1.5fr) minmax(120px,1fr) minmax(110px,1fr) minmax(120px,1fr) 80px auto;gap:14px}
        @media (max-width: 900px){.tn-row{grid-template-columns:1.4fr 1fr 1fr}.tn-head{display:none}.tn-row>.tn-act{grid-column:1/-1}}
        @media (max-width: 560px){.tn-row{grid-template-columns:1fr}}
      `}</style>
      <div style={{ maxWidth: 1240, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" onClick={onBack} style={{ ...btn(), padding: '7px 12px' }}>→ تنظیمات</button>
          <div style={{ flex: 1 }} />
          <button type="button" onClick={() => onGo('storagePkgs')} style={btn()}>بسته‌های فضا و درگاه پرداخت</button>
          <button type="button" onClick={() => onGo('dids')} style={btn()}>فهرست کامل شماره‌ها</button>
        </div>

        <section style={{ borderRadius: 24, background: `linear-gradient(135deg,${C.navy} 0%,#123A66 50%,#0D5C63 100%)`, color: '#fff', padding: '24px 24px 20px', boxShadow: '0 24px 50px -34px rgba(11,37,69,.65)', display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ flex: '1 1 280px' }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#5FD0C2' }}>مدیر کل · مراکز مستأجر</div>
            <h1 style={{ margin: '4px 0 0', fontSize: 26, fontFamily: "'Noto Kufi Arabic',sans-serif", fontWeight: 800 }}>مستأجرها</h1>
            <div style={{ fontSize: 13, color: '#C9D3E3', marginTop: 6, lineHeight: 1.8 }}>روی هر مرکز بزنید تا مشخصات، موبایل، اشتراک، شماره‌ها و قابلیت‌هایش را ویرایش کنید.</div>
            <button type="button" onClick={() => setOpen({ create: true })} style={{ ...btn(), border: 'none', color: C.navy, marginTop: 14, padding: '11px 18px', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon d={I.plus} /> مستأجر جدید</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(96px,1fr))', gap: 8, flex: '1 1 340px' }}>
            {[['all', 'کل مراکز', '#fff'], ['active', 'فعال', '#5FD0C2'], ['soon', 'نزدیک انقضا', '#FFD08A'], ['expired', 'منقضی', '#FFB4A8'], ['locked', 'قفل / غیرفعال', '#FFB4A8'], ['nomobile', 'بدون موبایل', '#FFD08A']].map(([id, l, c]) => {
              const n = id === 'locked' ? counts.locked + counts.disabled : counts[id];
              const on = status === id;
              return (
                <button key={id} type="button" onClick={() => setStatus(on ? 'all' : id === 'locked' ? 'locked' : id)} style={{ textAlign: 'right', border: '1px solid ' + (on ? 'rgba(255,255,255,.6)' : 'rgba(255,255,255,.16)'), background: on ? 'rgba(255,255,255,.2)' : 'rgba(255,255,255,.08)', borderRadius: 14, padding: '10px 12px', color: '#fff', cursor: 'pointer', fontFamily: 'inherit' }}>
                  <div style={{ fontSize: 11, color: '#C9D3E3' }}>{l}</div>
                  <div style={{ fontSize: 24, fontWeight: 800, color: c, fontFamily: "'Noto Kufi Arabic',sans-serif", lineHeight: 1.3 }}>{fa(n)}</div>
                </button>
              );
            })}
          </div>
        </section>

        <div style={{ position: 'sticky', top: 0, zIndex: 20, background: 'rgba(243,246,250,.92)', backdropFilter: 'blur(6px)', padding: '6px 0' }}>
          <div style={{ background: '#fff', border: '1px solid ' + C.line, borderRadius: 18, padding: 12, display: 'flex', flexDirection: 'column', gap: 10, boxShadow: '0 8px 24px -20px rgba(11,37,69,.5)' }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <div style={{ position: 'relative', flex: '1 1 260px' }}>
                <span style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', color: C.faint }}><Icon d={I.search} /></span>
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="جستجو: نام مرکز، شناسه، موبایل، نام کاربری یا شماره تلفن" style={{ ...inp, paddingRight: 38, background: C.soft }} />
              </div>
              <select value={plan} onChange={e => setPlan(e.target.value)} style={{ ...inp, width: 'auto' }}>
                <option value="">همه طرح‌ها</option>{periods.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
              <select value={price} onChange={e => setPrice(e.target.value)} style={{ ...inp, width: 'auto' }}>
                <option value="">پولی و رایگان</option><option value="paid">فقط پولی</option><option value="free">فقط رایگان</option>
              </select>
              <select value={sort} onChange={e => setSort(e.target.value)} style={{ ...inp, width: 'auto' }}>
                <option value="expiresAsc">مرتب: نزدیک‌ترین انقضا</option><option value="expiresDesc">مرتب: دورترین انقضا</option>
                <option value="nameAsc">مرتب: نام</option><option value="newest">مرتب: جدیدترین</option>
                <option value="callsDesc">مرتب: بیشترین تماس</option><option value="apptDesc">مرتب: بیشترین نوبت</option>
              </select>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {STATUS_FILTERS.map(([id, l]) => {
                const on = status === id;
                return (
                  <button key={id} type="button" onClick={() => setStatus(id)} style={{ border: '1px solid ' + (on ? C.navy : C.line), background: on ? C.navy : '#fff', color: on ? '#fff' : '#3A4A63', borderRadius: 999, padding: '6px 12px', fontSize: 12.5, cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                    {l}<span style={{ fontSize: 11, background: on ? 'rgba(255,255,255,.2)' : C.soft, borderRadius: 999, padding: '0 7px' }}>{fa(counts[id] ?? 0)}</span>
                  </button>
                );
              })}
              <div style={{ flex: 1 }} />
              <span style={{ fontSize: 12.5, color: C.mute }}>{fa(rows.length)} از {fa(tenants.length)} مرکز</span>
              {filtering ? <button type="button" onClick={() => { setQ(''); setStatus('all'); setPlan(''); setPrice(''); }} style={{ ...btn(), padding: '6px 12px', fontSize: 12 }}>پاک کردن فیلترها</button> : null}
            </div>
          </div>
        </div>

        <div className="tn-head" style={{ padding: '0 16px', fontSize: 11.5, color: C.faint, fontWeight: 700 }}>
          <div>مرکز</div><div>موبایل مدیر</div><div>شماره‌ها</div><div>اشتراک</div><div>فعالیت</div><div />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {rows.map(t => {
            const st = stateOf(t);
            const dids = t.dids || [];
            return (
              <div key={t.id} className="tn-row" onClick={() => setOpen({ id: t.id, tab: 'info' })} style={{ background: '#fff', border: '1px solid ' + C.line, borderRadius: 16, padding: '12px 16px', cursor: 'pointer', transition: 'box-shadow .15s, border-color .15s', borderRight: '4px solid ' + st.c }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                  <Avatar name={t.name} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: 15, fontFamily: "'Noto Kufi Arabic',sans-serif", whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.name}</div>
                    <div style={{ fontSize: 11.5, color: C.faint, marginTop: 1 }}><span dir="ltr">{t.adminUsername || t.slug}</span>{t.note ? ' · ' + t.note : ''}</div>
                  </div>
                </div>
                <div onClick={e => e.stopPropagation()}>
                  {t.mobile ? (
                    <button type="button" onClick={() => copy(t.mobile, 'موبایل')} title="کپی موبایل" style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer', fontFamily: 'inherit', color: C.navy, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ color: C.teal }}><Icon d={I.phone} s={15} /></span><b dir="ltr" style={{ fontSize: 14, letterSpacing: 0.4 }}>{fa(t.mobile)}</b>
                    </button>
                  ) : (
                    <button type="button" onClick={() => setOpen({ id: t.id, tab: 'info' })} style={{ border: '1px dashed #f1b98a', background: C.amberBg, color: C.amber, borderRadius: 999, padding: '4px 10px', fontSize: 11.5, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>+ ثبت موبایل</button>
                  )}
                  {t.adminName ? <div style={{ fontSize: 11, color: C.faint, marginTop: 2 }}>{t.adminName}</div> : null}
                </div>
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }} onClick={e => { e.stopPropagation(); setOpen({ id: t.id, tab: 'numbers' }); }}>
                  {dids.slice(0, 2).map(x => <span key={x.did} dir="ltr" style={{ background: C.blueBg, color: C.blue, borderRadius: 8, padding: '3px 8px', fontSize: 12, fontWeight: 800 }}>{x.did}</span>)}
                  {dids.length > 2 ? <span style={{ background: C.soft, color: C.mute, borderRadius: 8, padding: '3px 8px', fontSize: 12, fontWeight: 700 }}>+{fa(dids.length - 2)}</span> : null}
                  {!dids.length ? <span style={{ fontSize: 12, color: C.faint }}>بدون شماره</span> : null}
                </div>
                <div>
                  <span style={{ fontSize: 11.5, fontWeight: 800, color: st.c, background: st.bg, borderRadius: 999, padding: '3px 10px' }}>{st.label}</span>
                  <div style={{ fontSize: 12, color: st.id === 'expired' ? C.red : C.mute, marginTop: 4 }}>{expiryText(t)}</div>
                  <div style={{ fontSize: 11, color: C.faint, marginTop: 1 }}>{t.planLabel} · {money(t.priceToman)}</div>
                </div>
                <div style={{ fontSize: 12, color: C.mute, lineHeight: 1.8 }}>
                  <div>تماس: <b style={{ color: C.navy }}>{fa(t.callCount || 0)}</b></div>
                  <div>نوبت: <b style={{ color: C.navy }}>{fa(t.appointmentCount || 0)}</b></div>
                </div>
                <div className="tn-act" style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }} onClick={e => e.stopPropagation()}>
                  <button type="button" onClick={() => setOpen({ id: t.id, tab: 'info' })} style={{ ...btn('primary'), display: 'inline-flex', alignItems: 'center', gap: 5, padding: '8px 12px' }}><Icon d={I.edit} s={14} /> ویرایش</button>
                  <button type="button" onClick={() => onEnter(t)} title="ورود به پنل این مرکز" style={{ ...btn(), display: 'inline-flex', alignItems: 'center', gap: 5, padding: '8px 12px' }}><Icon d={I.enter} s={14} /> ورود</button>
                </div>
              </div>
            );
          })}
          {!rows.length ? (
            <div style={{ background: '#fff', border: '1px dashed ' + C.line, borderRadius: 18, padding: 36, textAlign: 'center', color: C.mute }}>
              <div style={{ fontSize: 15, fontWeight: 800, color: C.navy }}>مرکزی با این فیلتر پیدا نشد</div>
              <div style={{ fontSize: 13, marginTop: 6 }}>فیلترها را پاک کنید یا مستأجر جدید بسازید.</div>
            </div>
          ) : null}
        </div>
      </div>

      {open && (open.create || current) ? (
        <Drawer key={open.create ? 'new' : open.id + ':' + (current.updatedAt || '')} tenant={open.create ? null : current} data={data} startTab={open.tab}
          onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} toast={toast} onEnter={onEnter}
          onAddDid={onAddDid} reload={reload} />
      ) : null}
    </div>
  );
}
