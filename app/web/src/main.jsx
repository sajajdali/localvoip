import React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import Login from './Login.jsx';
import Paywall from './Paywall.jsx';
import { PayResult, readPayResult } from './Payments.jsx';
import { api, auth, setViewTenant } from './api.js';

// the platform admin's tenant picker survives a page refresh (the server ignores it for anyone else)
try { const v = JSON.parse(sessionStorage.getItem('cc.viewTenant') || 'null'); if (v && v.id) setViewTenant(v.id); } catch (e) { /* none */ }

// back from the payment gateway: ?pay=…, read once and taken off the address
const PAY_RESULT = readPayResult();

function Root() {
  const [payResult, setPayResult] = React.useState(PAY_RESULT);
  const [boot, setBoot] = React.useState(null);
  const [state, setState] = React.useState(auth.token() ? 'loading' : 'login');
  const [err, setErr] = React.useState('');
  const load = React.useCallback(async () => {
    setState('loading');
    try {
      const b = await api('/bootstrap');
      setBoot(b);
      setState(b && b.paywall ? 'paywall' : 'ready');
    } catch (e) {
      if (e.status === 402 || e.code === 'TENANT_LOCKED') {
        try {
          const mine = await api('/tenants/me');
          setBoot({ paywall: true, access: mine.access, tenant: mine.tenant, me: null });
          setState('paywall');
          return;
        } catch (_) { /* fall through */ }
      }
      setErr(e.message);
      setState(auth.token() ? 'error' : 'login');
    }
  }, []);
  React.useEffect(() => { if (state === 'loading') load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const overlay = payResult ? <PayResult r={payResult} onClose={() => setPayResult(null)} /> : null;
  if (state === 'login') return <>{overlay}<Login onDone={load} /></>;
  if (state === 'paywall') return <>{overlay}<Paywall boot={boot} onUnlocked={load} /></>;
  if (state === 'ready') return <>{overlay}<App boot={boot} /></>;
  return (
    <div dir="rtl" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: '#6b6e72', fontSize: 14 }}>
      {state === 'error' ? <div style={{ textAlign: 'center' }}>خطا در بارگذاری: {err}<br /><button onClick={load} style={{ marginTop: 12, border: 'none', background: '#2E2F31', color: '#fff', padding: '9px 18px', borderRadius: 10, cursor: 'pointer' }}>تلاش دوباره</button></div> : 'در حال بارگذاری…'}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<Root />);
