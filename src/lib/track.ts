// src/lib/track.ts — records anonymous visits and product views (server side: the module=track part of api/customers.js).
// - Each browser gets a random ID (no name, no phone, no IP stored). Registered customers are linked automatically when they log in.
// - Staff (anyone logged in to the admin/POS on this browser) are never tracked, so your own browsing doesn't pollute the reports.
const VID_KEY = 'tags_vid';
const SID_KEY = 'tags_sid';
const SKIP_PATHS = ['/admin', '/pos', '/driver', '/deliver', '/track', '/login', '/pos-login', '/manage-categories'];

const rand = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().replace(/-/g, '').slice(0, 20) : (Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 20));

function getVid(): string {
  try { let v = localStorage.getItem(VID_KEY); if (!v) { v = 'v' + rand(); localStorage.setItem(VID_KEY, v); } return v; }
  catch { return 'v' + rand(); }
}
function isStaff(): boolean { try { return !!localStorage.getItem('tags_token'); } catch { return false; } }
function skipPath(path: string): boolean { return SKIP_PATHS.some(p => path === p || path.startsWith(p + '/')) || /\/edit$/.test(path); }

// Finds a customer login token (JWT carrying a customerId) wherever the site stored it; staff tokens never match
function customerToken(): string {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!; if (k === 'tags_token') continue;
      const val = localStorage.getItem(k) || '';
      if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(val)) continue;
      const payload = JSON.parse(atob(val.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (payload && payload.customerId) return val;
    }
  } catch { /* ignore */ }
  return '';
}

let lastSentToken = '';
let lastPath = '';

function send(events: any[]) {
  try {
    fetch('/api/customers?module=track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events }), keepalive: true }).catch(() => {});
  } catch { /* tracking must never break the site */ }
}

export function track(type: 'pageview' | 'product_view' | 'search' | 'add_to_list' | 'whatsapp_click', data: Record<string, any> = {}) {
  try {
    if (typeof window === 'undefined' || isStaff()) return;
    const path = data.path || window.location.pathname + window.location.search;
    if (skipPath(window.location.pathname)) return;
    let sid = sessionStorage.getItem(SID_KEY); let newSession = false;
    if (!sid) { sid = 's' + rand(); sessionStorage.setItem(SID_KEY, sid); newSession = true; }
    const ev: any = { vid: getVid(), sid, type, path, newSession, ...data };
    if (newSession) {
      ev.ref = document.referrer || '';
      try { ev.utm = new URLSearchParams(window.location.search).get('utm_source') || new URLSearchParams(window.location.search).get('ref') || ''; } catch { /* ignore */ }
    }
    const tok = customerToken();
    if (tok && tok !== lastSentToken) { ev.token = tok; lastSentToken = tok; }
    send([ev]);
  } catch { /* ignore */ }
}

export function trackPageview(path: string) {
  if (path === lastPath) return;
  lastPath = path;
  track('pageview', { path });
}
