import React from 'react';
import { api } from './api.js';

/**
 * Real payments through the central gateway (Maliart): subscription renewal and storage packages.
 * startPayment sends the browser to the gateway; a free renewal (no price set) comes back at once.
 */
export const fa = s => String(s ?? '').replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
export const toman = n => fa((Number(n) || 0).toLocaleString('en-US')) + ' تومان';
const faDate = d => (d ? new Date(d).toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric' }) : '—');

export async function startPayment(body) {
  const r = await api('/tenants/me/pay', body);
  if (r.mode === 'free') return r;
  if (r.redirectForm && r.redirectForm.action) {
    const f = document.createElement('form');
    f.method = (r.redirectForm.method || 'POST').toUpperCase();
    f.action = r.redirectForm.action;
    Object.entries(r.redirectForm.inputs || {}).forEach(([k, v]) => {
      const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = String(v ?? ''); f.appendChild(i);
    });
    document.body.appendChild(f); f.submit();
    return { mode: 'gateway', leaving: true };
  }
  if (r.paymentUrl) { window.location.assign(r.paymentUrl); return { mode: 'gateway', leaving: true }; }
  throw new Error('لینک انتقال به درگاه بانکی تولید نشد.');
}

const STATUS = {
  paid: ['پرداخت‌شده', '#0A5C5B', '#E3F2F1'], free: ['تمدید رایگان', '#1D4E89', '#E2ECFA'], pending: ['در انتظار پرداخت', '#8a5a00', '#fcf3e0'],
  failed: ['ناموفق', '#b42318', '#fdeceb'], cancelled: ['لغو شد', '#5B6B82', '#EEF1F5'], expired: ['منقضی', '#5B6B82', '#EEF1F5'],
};

function GatewayBox() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, border: '1.5px solid #9FCFCC', background: '#F3FAF9', borderRadius: 14, padding: '10px 12px' }}>
      <span style={{ width: 30, height: 30, borderRadius: 9, background: '#0A5C5B', color: '#fff', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M2.5 10h19M6.5 15h4" /></svg>
      </span>
      <div style={{ fontSize: 12.5, lineHeight: 1.7 }}><b>درگاه مستقیم</b><div style={{ color: '#5B6B82', fontSize: 11.5 }}>پرداخت امن از درگاه مرکزی انجام می‌شود؛ بعد از پرداخت به همین پنل برمی‌گردید.</div></div>
    </div>
  );
}

/** The renewal box: price, new end date and the button (pay, or renew free). Used in the paywall and the account page. */
export function RenewBox({ onDone, compact }) {
  const [o, setO] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState(null);
  const load = React.useCallback(() => api('/tenants/me/pay/options').then(setO).catch(e => setMsg({ bad: true, text: e.message })), []);
  React.useEffect(() => { load(); }, [load]);

  const go = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await startPayment({ kind: 'renew' });
      if (r.leaving) return;
      setMsg({ text: r.message || 'تمدید انجام شد' });
      await load();
      setTimeout(() => onDone && onDone(r), 900);
    } catch (e) { setMsg({ bad: true, text: e.message }); }
    setBusy(false);
  };

  if (!o) return <div style={{ fontSize: 13, color: msg ? '#b42318' : '#7A889C', padding: '10px 0' }}>{msg ? msg.text : 'در حال بارگذاری اطلاعات تمدید…'}</div>;
  const r = o.renew || {};
  const canPay = o.canPay !== false;
  const label = r.free ? 'تمدید رایگان اشتراک' : 'پرداخت آنلاین و تمدید';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 8 }}>
        {[
          ['مدت تمدید', r.periodLabel || '—'],
          ['پایان فعلی', faDate(r.expiresAt)],
          ['پایان بعد از تمدید', r.allowed ? faDate(r.nextExpiresAt) : '—'],
          ['مبلغ قابل پرداخت', r.free ? 'رایگان' : toman(r.amount)],
        ].map(([k, v], i) => (
          <div key={k} style={{ background: i === 3 ? '#0B2545' : '#F7F9FC', color: i === 3 ? '#fff' : '#0B2545', borderRadius: 12, padding: '9px 12px' }}>
            <div style={{ fontSize: 11, opacity: 0.7 }}>{k}</div>
            <div style={{ fontWeight: 800, fontSize: i === 3 ? 16 : 13.5, marginTop: 2 }}>{v}</div>
          </div>
        ))}
      </div>
      {r.allowed && !r.free && !compact ? <GatewayBox /> : null}
      {r.allowed && r.free ? <div style={{ fontSize: 12.5, color: '#1D4E89', background: '#E2ECFA', borderRadius: 12, padding: '9px 12px', lineHeight: 1.8 }}>برای اشتراک شما مبلغی تعیین نشده؛ بدون پرداخت و با یک کلیک تمدید می‌شود.</div> : null}
      {!r.allowed && r.why ? <div style={{ fontSize: 12.5, color: r.free ? '#1D4E89' : '#8a5a00', background: r.free ? '#E2ECFA' : '#fcf3e0', borderRadius: 12, padding: '9px 12px', lineHeight: 1.8 }}>{r.why}</div> : null}
      {r.allowed && !r.free && !o.gateway?.enabled ? <div style={{ fontSize: 12.5, color: '#b42318', background: '#fdeceb', borderRadius: 12, padding: '9px 12px' }}>پرداخت آنلاین در حال حاضر فعال نیست؛ با مدیر سامانه تماس بگیرید.</div> : null}
      {o.pending ? <div style={{ fontSize: 12, color: '#8a5a00' }}>یک پرداخت نیمه‌تمام دارید؛ اگر پول از حسابتان کم شده، چند دقیقه بعد همین صفحه را باز کنید تا خودکار ثبت شود.</div> : null}
      {msg ? <div style={{ fontSize: 13, borderRadius: 12, padding: '9px 12px', color: msg.bad ? '#b42318' : '#0A5C5B', background: msg.bad ? '#fdeceb' : '#E3F2F1' }}>{msg.text}</div> : null}
      {r.allowed && canPay ? (
        <button type="button" disabled={busy || (!r.free && !o.gateway?.enabled)} onClick={go}
          style={{ border: 'none', background: r.free ? 'linear-gradient(135deg,#1D4E89,#0A5C5B)' : 'linear-gradient(135deg,#0A5C5B,#1D4E89)', color: '#fff', padding: '12px 16px', borderRadius: 12, cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', fontWeight: 800, fontSize: 14, opacity: busy || (!r.free && !o.gateway?.enabled) ? 0.6 : 1 }}>
          {busy ? (r.free ? 'در حال تمدید…' : 'در حال انتقال به درگاه…') : r.free ? label : `${label} · ${toman(r.amount)}`}
        </button>
      ) : null}
      {r.allowed && !canPay ? <div style={{ fontSize: 12, color: '#7A889C' }}>فقط مدیر مرکز می‌تواند تمدید کند.</div> : null}
    </div>
  );
}

/** Account page card: renewal + the payment history. */
export function SubscriptionCard({ onDone }) {
  const [hist, setHist] = React.useState(null);
  React.useEffect(() => { api('/tenants/me/pay/options').then(o => setHist(o.payments || [])).catch(() => setHist([])); }, []);
  return (
    <div style={{ background: '#fff', border: '1px solid #C7D7EE', borderRadius: 16, padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ fontWeight: 800 }}>تمدید اشتراک</div>
      <RenewBox onDone={onDone} />
      {hist && hist.length ? (
        <div style={{ borderTop: '1px dashed #DDE3EC', paddingTop: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>سوابق پرداخت</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {hist.slice(0, 10).map(p => {
              const [t, c, bg] = STATUS[p.status] || [p.status, '#5B6B82', '#EEF1F5'];
              return (
                <div key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5, background: '#F7F9FC', borderRadius: 10, padding: '7px 10px' }}>
                  <span style={{ fontWeight: 700, color: c, background: bg, borderRadius: 999, padding: '2px 9px', fontSize: 11 }}>{t}</span>
                  <span>{p.kind === 'storage' ? 'خرید فضا' : 'تمدید اشتراک'}</span>
                  <span style={{ fontWeight: 700 }}>{p.amount ? toman(p.amount) : 'رایگان'}</span>
                  <span style={{ color: '#7A889C' }}>{new Date(p.at).toLocaleString('fa-IR')}</span>
                  {p.invoiceNumber ? <span dir="ltr" style={{ color: '#7A889C', fontSize: 11 }}>{p.invoiceNumber}</span> : null}
                  {p.referenceId ? <span style={{ color: '#0A5C5B', fontSize: 11 }}>پیگیری: <b dir="ltr">{p.referenceId}</b></span> : null}
                  {p.failureReason && p.status !== 'paid' ? <span style={{ color: '#b42318', fontSize: 11 }}>{p.failureReason}</span> : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** After the gateway: the outcome screen (?pay=success|failed|cancelled|pending). */
export function readPayResult() {
  try {
    const q = new URLSearchParams(location.search);
    if (!q.get('pay')) return null;
    const r = { pay: q.get('pay'), kind: q.get('kind') || 'renew', inv: q.get('inv') || '', amount: Number(q.get('amount')) || 0, ref: q.get('ref') || '', msg: q.get('msg') || '' };
    history.replaceState(null, '', location.pathname);
    return r;
  } catch (e) { return null; }
}

export function PayResult({ r, onClose }) {
  const ok = r.pay === 'success';
  const head = ok ? 'پرداخت شما با موفقیت انجام شد'
    : r.pay === 'cancelled' ? (r.kind === 'storage' ? 'پرداخت خرید فضا لغو شد' : 'پرداخت تمدید لغو شد')
      : r.pay === 'pending' ? 'پرداخت هنوز تأیید نشده'
        : 'پرداخت ناموفق بود';
  const color = ok ? '#0A5C5B' : r.pay === 'pending' ? '#8a5a00' : '#b42318';
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const retry = async () => {
    setBusy(true); setErr('');
    try { await startPayment({ kind: 'renew' }); } catch (e) { setErr(e.message); setBusy(false); }
  };
  return (
    <div dir="rtl" style={{ position: 'fixed', inset: 0, zIndex: 400, background: 'rgba(11,37,69,.45)', backdropFilter: 'blur(4px)', display: 'grid', placeItems: 'center', padding: 20, fontFamily: 'IRANSansX, Tahoma, sans-serif', color: '#0B2545' }}>
      <div style={{ width: '100%', maxWidth: 420, background: '#fff', borderRadius: 22, padding: '26px 22px', boxShadow: '0 30px 60px -20px rgba(11,37,69,.5)', display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center', textAlign: 'center' }}>
        <div style={{ width: 64, height: 64, borderRadius: '50%', background: ok ? '#E3F2F1' : r.pay === 'pending' ? '#fcf3e0' : '#fdeceb', color, display: 'grid', placeItems: 'center', fontSize: 30, fontWeight: 800 }}>{ok ? '✓' : r.pay === 'pending' ? '…' : '✕'}</div>
        <div style={{ fontSize: 18, fontWeight: 800, color }}>{head}</div>
        {r.msg ? <div style={{ fontSize: 13, color: '#3A4A63', lineHeight: 1.9 }}>{r.msg}</div> : null}
        <div style={{ width: '100%', background: '#F7F9FC', borderRadius: 14, padding: '10px 14px', fontSize: 12.5, lineHeight: 2, textAlign: 'right' }}>
          <div>بابت: <b>{r.kind === 'storage' ? 'خرید فضای ذخیره‌سازی' : 'تمدید اشتراک'}</b></div>
          {r.amount ? <div>مبلغ: <b>{toman(r.amount)}</b></div> : null}
          {r.ref ? <div>شماره پیگیری: <b dir="ltr">{r.ref}</b></div> : null}
          {r.inv ? <div>شماره فاکتور: <b dir="ltr">{r.inv}</b></div> : null}
          <div>درگاه: <b>درگاه مستقیم</b></div>
        </div>
        {err ? <div style={{ fontSize: 12.5, color: '#b42318' }}>{err}</div> : null}
        <div style={{ display: 'flex', gap: 8, width: '100%' }}>
          {!ok && r.pay !== 'pending' && r.kind === 'renew' ? <button type="button" disabled={busy} onClick={retry} style={{ flex: 1, border: 'none', background: 'linear-gradient(135deg,#0A5C5B,#1D4E89)', color: '#fff', padding: '11px', borderRadius: 12, fontFamily: 'inherit', fontWeight: 800, cursor: 'pointer' }}>{busy ? '…' : 'پرداخت مجدد'}</button> : null}
          <button type="button" onClick={onClose} style={{ flex: 1, border: ok ? 'none' : '1px solid #E3E8EF', background: ok ? '#0B2545' : '#fff', color: ok ? '#fff' : '#3A4A63', padding: '11px', borderRadius: 12, fontFamily: 'inherit', fontWeight: 700, cursor: 'pointer' }}>{ok ? 'ورود به پنل' : 'بستن'}</button>
        </div>
      </div>
    </div>
  );
}

/** Platform admin: the central gateway's switch. */
export function GatewaySettings({ toast }) {
  const [c, setC] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  React.useEffect(() => { api('/pay/settings').then(setC).catch(e => setErr(e.message)); }, []);
  const save = async next => {
    setBusy(true); setErr('');
    try { const r = await api('/pay/settings', next, 'PUT'); setC(r); toast && toast(r.enabled ? 'درگاه مستقیم روشن شد' : 'درگاه مستقیم خاموش شد'); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  if (!c) return <div style={{ fontSize: 13, color: err ? '#b42318' : '#7A889C' }}>{err || 'در حال بارگذاری درگاه پرداخت…'}</div>;
  return (
    <div style={{ background: '#fff', border: '1.5px solid ' + (c.enabled ? '#9FCFCC' : '#E3E8EF'), borderRadius: 16, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 800 }}>درگاه مستقیم (پرداخت مرکزی)</div>
          <div style={{ fontSize: 12, color: '#5B6B82', marginTop: 3, lineHeight: 1.8 }}>درگاه مستقل برای تمدید اشتراک و خرید فضای ذخیره‌سازی مستأجرها. مستأجری که برایش مبلغ تعیین نشده، بعد از پایان اشتراک رایگان تمدید می‌کند.</div>
        </div>
        <button type="button" disabled={busy} onClick={() => save({ ...c, enabled: !c.enabled })} style={{ width: 46, height: 26, borderRadius: 99, border: 'none', background: c.enabled ? '#0A5C5B' : '#C9D2DE', display: 'flex', justifyContent: c.enabled ? 'flex-end' : 'flex-start', alignItems: 'center', padding: 3, cursor: 'pointer', flexShrink: 0 }}>
          <span style={{ width: 20, height: 20, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.2)' }} />
        </button>
      </div>
      <div style={{ fontSize: 12, color: '#7A889C' }}>آدرس درگاه: <b dir="ltr">{c.baseUrl || '—'}</b> · واحد پول: تومان</div>
      {err ? <div style={{ fontSize: 12.5, color: '#b42318' }}>{err}</div> : null}
    </div>
  );
}
