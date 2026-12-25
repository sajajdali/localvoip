import React from 'react';
import { api, auth } from './api.js';
import { RenewBox } from './Payments.jsx';

const REASON = {
  expired: 'اشتراک شما به پایان رسیده است',
  locked: 'دسترسی حساب قفل شده است',
  disabled: 'حساب مستأجر غیرفعال است',
};

export default function Paywall({ boot, onUnlocked }) {
  const t = (boot && boot.tenant) || {};
  const access = (boot && boot.access) || {};
  const me = (boot && boot.me) || {};
  const impersonating = !!me.impersonating;
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState('');
  const reason = REASON[access.reason] || REASON.locked;

  const returnToAdmin = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await api('/auth/stop-impersonate', {});
      auth.endImpersonate(r.token);
      location.reload();
    } catch (e) {
      try { auth.endImpersonate(''); location.reload(); }
      catch (_) { setMsg(e.message || 'بازگشت ناموفق بود'); setBusy(false); }
    }
  };

  return (
    <div dir="rtl" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: 'linear-gradient(160deg,#F7F9FC 0%,#EEF8F7 45%,#E2ECFA 100%)', fontFamily: 'IRANSansX, Tahoma, sans-serif', color: '#0B2545' }}>
      <div style={{ width: '100%', maxWidth: 440, background: '#fff', border: '1px solid #E3E8EF', borderRadius: 20, padding: '28px 24px', boxShadow: '0 12px 40px rgba(11,37,69,.08)', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ fontSize: 13, color: '#5B6B82', fontWeight: 600 }}>voip.s8n.ir · پنل مستأجر</div>
        <h1 style={{ margin: 0, fontSize: 22, fontFamily: "'Noto Kufi Arabic',sans-serif" }}>{t.name || 'اشتراک'}</h1>
        <div style={{ background: '#fdeceb', border: '1px solid #f5c2c0', borderRadius: 12, padding: '12px 14px', color: '#b42318', fontSize: 14, fontWeight: 600 }}>{reason}</div>
        <RenewBox onDone={() => onUnlocked && onUnlocked()} />
        {msg && <div style={{ fontSize: 13, color: '#b42318', background: '#F7F9FC', borderRadius: 10, padding: '10px 12px' }}>{msg}</div>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
          {impersonating ? (
            <button type="button" disabled={busy} onClick={returnToAdmin} style={{ border: 'none', background: '#B45309', color: '#fff', padding: '10px 16px', borderRadius: 12, cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', fontWeight: 700, fontSize: 13 }}>
              بازگشت به مدیریت
            </button>
          ) : null}
          <button type="button" onClick={() => auth.logout()} style={{ border: 'none', background: 'transparent', color: '#7A889C', padding: '8px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 12 }}>
            خروج از حساب
          </button>
        </div>
      </div>
    </div>
  );
}
