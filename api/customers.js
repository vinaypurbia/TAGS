import { MongoClient, ObjectId } from 'mongodb';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const uri = process.env.TAGS_MONGO;

// Cash on Delivery rule (keep in step with OrderSummary.tsx): only Udaipur, only orders of ₹1,000 or more
const COD_RULES = { city: 'udaipur', pinPrefix: '313', minOrder: 1000 };
const JWT_SECRET = process.env.JWT_SECRET || 'tags-customer-secret-2026';
const GMAIL_USER = 'tags.udr@gmail.com';
const GMAIL_PASS = process.env.GMAIL_APP_PASSWORD; // Gmail App Password in Vercel env

let client;
async function getClient() {
  if (!client) { client = new MongoClient(uri); await client.connect(); }
  return client;
}

// Send OTP email via Gmail SMTP using fetch (no nodemailer needed)
async function sendOTPEmail(toEmail, otp, customerName) {
  // Use Gmail API via fetch with OAuth2 — simpler: use SMTP via nodemailer
  // Since nodemailer is not in package.json, use a simple fetch to a free SMTP relay
  // We'll use Gmail's SMTP via the smtp-relay approach with encoded credentials
  try {
    const subject = 'Your TAGS Login OTP';
    const body = `Hi ${customerName || 'there'},\n\nYour TAGS login OTP is: ${otp}\n\nThis OTP is valid for 10 minutes.\n\nIf you didn't request this, ignore this email.\n\n— TAGS Team`;

    // Use Resend API (free tier: 3000 emails/month) if available, else fallback
    if (process.env.RESEND_API_KEY) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: 'TAGS Store <onboarding@resend.dev>', to: toEmail, subject, text: body }),
      });
      return res.ok;
    }

    // Fallback: EmailJS public API (no backend needed)
    if (process.env.EMAILJS_SERVICE_ID) {
      const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service_id: process.env.EMAILJS_SERVICE_ID,
          template_id: process.env.EMAILJS_TEMPLATE_ID,
          user_id: process.env.EMAILJS_PUBLIC_KEY,
          template_params: { to_email: toEmail, to_name: customerName || 'Customer', otp, reply_to: GMAIL_USER },
        }),
      });
      return res.ok;
    }

    return false;
  } catch (err) {
    console.error('OTP email error:', err);
    return false;
  }
}

// ─── ORDER STATUS EMAIL ────────────────────────────────────────────────────────
async function sendOrderEmail(toEmail, customerName, eventType, orderData) {
  if (!toEmail || !process.env.RESEND_API_KEY) return false;

  const { orderId, items = [], totalAmount = 0, deliveryAddress = '', trackUrl = '' } = orderData;
  const fmt = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

  const itemRows = items.map(i =>
    `<tr>
      <td style="padding:6px 0;border-bottom:1px solid #f0f0f0;color:#444;">${i.productName || i.name || 'Item'}</td>
      <td style="padding:6px 0;border-bottom:1px solid #f0f0f0;text-align:center;color:#444;">×${i.quantity}</td>
      <td style="padding:6px 0;border-bottom:1px solid #f0f0f0;text-align:right;color:#444;">${fmt((i.price || 0) * (i.quantity || 1))}</td>
    </tr>`
  ).join('');

  const configs = {
    placed: {
      subject: `Order Confirmed – ${orderId} | TAGS`,
      badge: '#FA5600',
      badgeText: '🛍️ Order Placed',
      headline: `Thanks for your order, ${customerName}!`,
      body: `We've received your order and it's being reviewed. You'll get another email once it's confirmed.`,
      cta: trackUrl ? `<a href="${trackUrl}" style="display:inline-block;margin-top:16px;background:#FA5600;color:#fff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;">Track Order</a>` : '',
    },
    confirmed: {
      subject: `Order Confirmed ✅ – ${orderId} | TAGS`,
      badge: '#16a34a',
      badgeText: '✅ Confirmed',
      headline: `Your order is confirmed!`,
      body: `Great news ${customerName}! We've confirmed your order and it's being packed and prepared for delivery.`,
      cta: trackUrl ? `<a href="${trackUrl}" style="display:inline-block;margin-top:16px;background:#16a34a;color:#fff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;">Track Order</a>` : '',
    },
    out_for_delivery: {
      subject: `Out for Delivery 🚚 – ${orderId} | TAGS`,
      badge: '#7c3aed',
      badgeText: '🚚 Out for Delivery',
      headline: `Your order is on its way!`,
      body: `Hello ${customerName}! Your order is out for delivery. Our driver is heading to your location now.`,
      cta: trackUrl ? `<a href="${trackUrl}" style="display:inline-block;margin-top:16px;background:#7c3aed;color:#fff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:700;">Live Track Driver</a>` : '',
    },
    delivered: {
      subject: `Delivered! 🎉 – ${orderId} | TAGS`,
      badge: '#0ea5e9',
      badgeText: '🎉 Delivered',
      headline: `Order delivered successfully!`,
      body: `Hello ${customerName}! Your order has been delivered. We hope you enjoy your purchase. Thank you for shopping with TAGS!`,
      cta: '',
    },
  };

  const cfg = configs[eventType];
  if (!cfg) return false;

  const html = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f5f5;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f5;padding:32px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);">
        <!-- Header -->
        <tr><td style="background:#1A1A1A;padding:28px 32px;text-align:center;">
          <span style="font-size:28px;font-weight:900;letter-spacing:-1px;color:#fff;text-transform:uppercase;">
            <span style="color:#FA5600">T</span>AGS
          </span>
        </td></tr>
        <!-- Badge -->
        <tr><td style="padding:24px 32px 0;text-align:center;">
          <span style="display:inline-block;background:${cfg.badge};color:#fff;font-weight:700;font-size:14px;padding:6px 18px;border-radius:999px;">
            ${cfg.badgeText}
          </span>
        </td></tr>
        <!-- Headline -->
        <tr><td style="padding:16px 32px 8px;text-align:center;">
          <h1 style="margin:0;font-size:22px;font-weight:800;color:#1A1A1A;">${cfg.headline}</h1>
          <p style="margin:10px 0 0;font-size:15px;color:#555;">${cfg.body}</p>
        </td></tr>
        <!-- Order ref -->
        <tr><td style="padding:20px 32px 0;">
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#f9f9f9;border-radius:10px;padding:14px 18px;">
            <tr>
              <td style="font-size:13px;color:#888;font-weight:600;">ORDER ID</td>
              <td style="font-size:13px;color:#1A1A1A;font-weight:800;text-align:right;">${orderId}</td>
            </tr>
            ${deliveryAddress ? `<tr><td style="font-size:13px;color:#888;font-weight:600;padding-top:6px;">DELIVER TO</td><td style="font-size:13px;color:#444;text-align:right;padding-top:6px;">${deliveryAddress}</td></tr>` : ''}
            <tr>
              <td style="font-size:13px;color:#888;font-weight:600;padding-top:6px;">TOTAL</td>
              <td style="font-size:15px;color:#FA5600;font-weight:900;text-align:right;padding-top:6px;">${fmt(totalAmount)}</td>
            </tr>
          </table>
        </td></tr>
        <!-- Items -->
        ${itemRows ? `<tr><td style="padding:20px 32px 0;">
          <p style="margin:0 0 8px;font-size:12px;font-weight:700;color:#888;text-transform:uppercase;letter-spacing:.5px;">Items</p>
          <table width="100%" cellpadding="0" cellspacing="0">${itemRows}</table>
        </td></tr>` : ''}
        <!-- CTA -->
        ${cfg.cta ? `<tr><td style="padding:24px 32px;text-align:center;">${cfg.cta}</td></tr>` : '<tr><td style="padding:24px 32px 0;"></td></tr>'}
        <!-- Footer -->
        <tr><td style="background:#f5f5f5;padding:20px 32px;text-align:center;border-top:1px solid #ebebeb;">
          <p style="margin:0;font-size:12px;color:#aaa;">TAGS Store &bull; ta-gs.online</p>
          <p style="margin:6px 0 0;font-size:11px;color:#ccc;">You're receiving this because you placed an order with us.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'TAGS Store <orders@ta-gs.online>',
        to: toEmail,
        subject: cfg.subject,
        html,
      }),
    });
    const data = await res.json();
    if (!res.ok) { console.error('Resend order email error:', data); return false; }
    return true;
  } catch (err) {
    console.error('sendOrderEmail failed:', err);
    return false;
  }
}

// ═══════════════════════════════════════════════════════════════════════════════════════════
// VISITOR TRACKING (module=track) — who visits the shop and what they browse, plus the admin reports.
// Lives in this file because the hosting plan limits how many files can sit in /api.
//   POST /api/customers?module=track                       browser tracker (no login; stores no IP address)
//   GET  /api/customers?module=track&report=summary|products|searches|visitors|visitor&days=30   (admin/manager only)
// ═══════════════════════════════════════════════════════════════════════════════════════════
let trackIndexed = false;
async function ensureTrackIndexes(db) {
  if (trackIndexed) return;
  trackIndexed = true;
  try {
    await db.collection('visitEvents').createIndex({ at: 1 }, { expireAfterSeconds: 180 * 24 * 3600 });   // raw events are kept 180 days
    await db.collection('visitEvents').createIndex({ vid: 1, at: -1 });
    await db.collection('visitEvents').createIndex({ productId: 1, at: -1 });
    await db.collection('visitors').createIndex({ vid: 1 }, { unique: true });
    await db.collection('visitors').createIndex({ lastSeen: -1 });
  } catch (e) { console.error('track index error', e.message); }
}

const TRACK_TYPES = new Set(['pageview', 'product_view', 'search', 'add_to_list', 'whatsapp_click', 'identify']);
const TRACK_BOT = /bot|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|monitor|curl\/|wget|python-requests|go-http|axios|node-fetch|preview/i;
const trackCut = (v, n) => String(v ?? '').slice(0, n);

function trackParseUA(ua) {
  const device = /iPad|Tablet/i.test(ua) ? 'tablet' : /Mobi|Android|iPhone/i.test(ua) ? 'mobile' : 'desktop';
  const browser = /FBAN|FBAV/i.test(ua) ? 'Facebook app' : /Instagram/i.test(ua) ? 'Instagram app' : /SamsungBrowser/i.test(ua) ? 'Samsung'
    : /Edg\//i.test(ua) ? 'Edge' : /OPR\/|Opera/i.test(ua) ? 'Opera' : /Firefox/i.test(ua) ? 'Firefox' : /Chrome/i.test(ua) ? 'Chrome' : /Safari/i.test(ua) ? 'Safari' : 'Other';
  return { device, browser };
}
function trackClassifySource(ref, utm, host) {
  if (utm) return trackCut(utm, 30).toLowerCase();
  if (!ref) return 'direct';
  let h = '';
  try { h = new URL(ref).hostname.toLowerCase(); } catch { return 'direct'; }
  if (host && h.endsWith(String(host).split(':')[0])) return 'direct';
  if (/google\./.test(h)) return 'google'; if (/bing\./.test(h)) return 'bing';
  if (/facebook\.|fb\.com|fb\.me/.test(h)) return 'facebook'; if (/instagram\./.test(h)) return 'instagram';
  if (/whatsapp\.|wa\.me/.test(h)) return 'whatsapp'; if (/youtube\.|youtu\.be/.test(h)) return 'youtube';
  if (/t\.co$|twitter\.|x\.com/.test(h)) return 'twitter';
  return h.replace(/^www\./, '').slice(0, 40);
}

// Reports are for staff only: the staff token is checked by your existing business auth, and must belong to an admin or manager.
async function trackRequireAdmin(req) {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ')) return { ok: false, status: 401, error: 'Please log in to the admin panel again.' };
  try {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const r = await fetch(`https://${host}/api/business?module=auth&action=verify`, { headers: { Authorization: auth }, signal: AbortSignal.timeout(7000) });
    const d = await r.json().catch(() => ({}));
    if (!d.valid) return { ok: false, status: 401, error: 'Your admin session is not valid. Please log in again.' };
    const payload = jwt.decode(auth.slice(7)) || {};
    const role = payload.role || payload.user?.role || d.user?.role || d.role;
    if (role !== 'admin' && role !== 'manager') return { ok: false, status: 403, error: 'Only an admin or manager can open visitor reports.', payloadKeys: Object.keys(payload) };
    return { ok: true };
  } catch (e) { return { ok: false, status: 500, error: 'Could not check your admin session.' }; }
}


async function handleTrack(req, res, db) {
  res.setHeader('Cache-Control', 'no-store');
  await ensureTrackIndexes(db);
  try {
    // ───────────── ingest ─────────────
    if (req.method === 'POST') {
      const ua = String(req.headers['user-agent'] || '');
      if (TRACK_BOT.test(ua)) return res.status(204).end();
      let b = req.body;
      if (typeof b === 'string') { try { b = JSON.parse(b); } catch { return res.status(204).end(); } }
      const raw = Array.isArray(b?.events) ? b.events : (b ? [b] : []);
      const now = new Date();
      const { device, browser } = trackParseUA(ua);
      const dec = v => { try { return decodeURIComponent(String(v || '')); } catch { return ''; } };
      const city = trackCut(dec(req.headers['x-vercel-ip-city']), 60), region = trackCut(req.headers['x-vercel-ip-country-region'], 10), country = trackCut(req.headers['x-vercel-ip-country'], 4);
      const host = req.headers['x-forwarded-host'] || req.headers.host;

      const docs = []; let vid = '', newSession = false, source = '', token = '';
      for (const e of raw.slice(0, 20)) {
        if (!e || !/^[A-Za-z0-9_-]{8,40}$/.test(String(e.vid || '')) || !TRACK_TYPES.has(e.type)) continue;
        vid = e.vid; if (e.token) token = String(e.token).slice(0, 2000);
        if (e.type === 'identify') continue;
        const ns = e.newSession === true;
        if (ns) { newSession = true; source = trackClassifySource(String(e.ref || ''), String(e.utm || ''), host); }
        docs.push({
          vid, sid: trackCut(e.sid, 40), type: e.type, path: trackCut(e.path, 200),
          productId: trackCut(e.productId, 40), productName: trackCut(e.productName, 150), category: trackCut(e.category, 60),
          query: trackCut(e.query, 100).toLowerCase().trim(), results: Number.isFinite(e.results) ? e.results : null,
          newSession: ns, source: ns ? source : '', city, region, country, device, browser, at: now,
        });
      }
      if (!vid) return res.status(204).end();
      if (docs.length) await db.collection('visitEvents').insertMany(docs, { ordered: false });

      const inc = { events: docs.length, productViews: docs.filter(d => d.type === 'product_view').length, searches: docs.filter(d => d.type === 'search').length, addsToList: docs.filter(d => d.type === 'add_to_list').length };
      if (newSession) inc.sessions = 1;
      const set = { lastSeen: now, city, region, device, browser };
      const update = { $setOnInsert: { vid, firstSeen: now, firstSource: source || 'direct' }, $set: set, $inc: inc };
      if (newSession) update.$set.lastSource = source;

      // Link this browser to a registered customer when a valid customer login token is sent
      if (token) {
        try {
          const p = jwt.verify(token, JWT_SECRET);
          if (p?.customerId && ObjectId.isValid(String(p.customerId))) {
            const c = await db.collection('customers').findOne({ _id: new ObjectId(String(p.customerId)) }, { projection: { name: 1, phone: 1 } });
            if (c) update.$set.customer = { id: String(c._id), name: c.name || '', phone: c.phone || '', linkedAt: now };
          }
        } catch { /* not a customer token — ignore (staff tokens are never linked) */ }
      }
      await db.collection('visitors').updateOne({ vid }, update, { upsert: true });
      return res.status(204).end();
    }

    // ───────────── reports (admin only) ─────────────
    if (req.method === 'GET') {
      const auth = await trackRequireAdmin(req);
      if (!auth.ok) return res.status(auth.status).json({ error: auth.error, payloadKeys: auth.payloadKeys });
      const events = db.collection('visitEvents'), visitors = db.collection('visitors');
      const days = Math.min(180, Math.max(1, parseInt(String(req.query.days || '30'), 10) || 30));
      const since = new Date(Date.now() - days * 86400000);
      const report = String(req.query.report || 'summary');

      if (report === 'summary') {
        const m = { at: { $gte: since } };
        const sess = { at: { $gte: since }, newSession: true };
        const [perDay, uniq, sessions, views, newVis, known, sources, devices, cities, browsers] = await Promise.all([
          events.aggregate([{ $match: m }, { $group: { _id: { d: { $dateToString: { format: '%Y-%m-%d', date: '$at', timezone: 'Asia/Kolkata' } }, v: '$vid' } } }, { $group: { _id: '$_id.d', visitors: { $sum: 1 } } }, { $sort: { _id: 1 } }]).toArray(),
          events.aggregate([{ $match: m }, { $group: { _id: '$vid' } }, { $count: 'n' }]).toArray(),
          events.countDocuments(sess),
          events.countDocuments({ ...m, type: 'product_view' }),
          visitors.countDocuments({ firstSeen: { $gte: since } }),
          visitors.countDocuments({ lastSeen: { $gte: since }, 'customer.id': { $exists: true } }),
          events.aggregate([{ $match: sess }, { $group: { _id: '$source', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 8 }]).toArray(),
          events.aggregate([{ $match: sess }, { $group: { _id: '$device', n: { $sum: 1 } } }, { $sort: { n: -1 } }]).toArray(),
          events.aggregate([{ $match: { ...sess, city: { $ne: '' } } }, { $group: { _id: '$city', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 8 }]).toArray(),
          events.aggregate([{ $match: sess }, { $group: { _id: '$browser', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 6 }]).toArray(),
        ]);
        const visitorsN = uniq[0]?.n || 0;
        return res.status(200).json({ days, visitors: visitorsN, newVisitors: newVis, returningVisitors: Math.max(0, visitorsN - newVis), sessions, productViews: views, knownCustomers: known,
          perDay: perDay.map(x => ({ day: x._id, visitors: x.visitors })),
          sources: sources.map(x => ({ name: x._id || 'direct', n: x.n })), devices: devices.map(x => ({ name: x._id, n: x.n })),
          cities: cities.map(x => ({ name: x._id, n: x.n })), browsers: browsers.map(x => ({ name: x._id, n: x.n })) });
      }

      if (report === 'products') {
        const rows = await events.aggregate([
          { $match: { at: { $gte: since }, type: { $in: ['product_view', 'add_to_list'] }, productId: { $ne: '' } } },
          { $group: { _id: '$productId', name: { $last: '$productName' }, category: { $last: '$category' },
              views: { $sum: { $cond: [{ $eq: ['$type', 'product_view'] }, 1, 0] } }, adds: { $sum: { $cond: [{ $eq: ['$type', 'add_to_list'] }, 1, 0] } }, v: { $addToSet: '$vid' } } },
          { $project: { name: 1, category: 1, views: 1, adds: 1, visitors: { $size: '$v' } } },
          { $sort: { views: -1 } }, { $limit: 60 },
        ]).toArray();
        const repeat = await events.aggregate([
          { $match: { at: { $gte: since }, type: 'product_view', productId: { $ne: '' } } },
          { $group: { _id: { v: '$vid', p: '$productId' }, n: { $sum: 1 }, name: { $last: '$productName' }, last: { $max: '$at' } } },
          { $match: { n: { $gte: 3 } } }, { $sort: { n: -1, last: -1 } }, { $limit: 30 },
        ]).toArray();
        const vmap = new Map((await visitors.find({ vid: { $in: repeat.map(r => r._id.v) } }).project({ vid: 1, customer: 1, city: 1, device: 1 }).toArray()).map(v => [v.vid, v]));
        return res.status(200).json({ days,
          products: rows.map(r => ({ productId: r._id, name: r.name, category: r.category, views: r.views, adds: r.adds, visitors: r.visitors })),
          repeatViewers: repeat.map(r => { const v = vmap.get(r._id.v) || {}; return { vid: r._id.v, productId: r._id.p, name: r.name, count: r.n, last: r.last, customerName: v.customer?.name || '', customerPhone: v.customer?.phone || '', city: v.city || '', device: v.device || '' }; }) });
      }

      if (report === 'searches') {
        const rows = await events.aggregate([
          { $match: { at: { $gte: since }, type: 'search', query: { $ne: '' } } },
          { $group: { _id: '$query', n: { $sum: 1 }, visitors: { $addToSet: '$vid' }, minResults: { $min: '$results' }, lastResults: { $last: '$results' }, last: { $max: '$at' } } },
          { $project: { n: 1, visitors: { $size: '$visitors' }, minResults: 1, lastResults: 1, last: 1 } }, { $sort: { n: -1 } }, { $limit: 80 },
        ]).toArray();
        return res.status(200).json({ days, searches: rows.map(r => ({ query: r._id, n: r.n, visitors: r.visitors, results: r.lastResults, nothingFound: r.lastResults === 0, last: r.last })) });
      }

      if (report === 'visitors') {
        const filter = { lastSeen: { $gte: since } };
        if (String(req.query.known || '') === '1') filter['customer.id'] = { $exists: true };
        const list = await visitors.find(filter).sort({ lastSeen: -1 }).limit(120).toArray();
        return res.status(200).json({ days, visitors: list.map(v => ({ vid: v.vid, firstSeen: v.firstSeen, lastSeen: v.lastSeen, sessions: v.sessions || 0, events: v.events || 0, productViews: v.productViews || 0, searches: v.searches || 0, addsToList: v.addsToList || 0,
          city: v.city || '', device: v.device || '', browser: v.browser || '', source: v.firstSource || '', customer: v.customer || null })) });
      }

      if (report === 'visitor') {
        const vid = String(req.query.vid || '');
        if (!/^[A-Za-z0-9_-]{8,40}$/.test(vid)) return res.status(400).json({ error: 'vid is required' });
        const [v, ev] = await Promise.all([visitors.findOne({ vid }), events.find({ vid }).sort({ at: -1 }).limit(200).toArray()]);
        return res.status(200).json({ visitor: v ? { vid, customer: v.customer || null, city: v.city, device: v.device, browser: v.browser, firstSeen: v.firstSeen, lastSeen: v.lastSeen } : null,
          events: ev.map(e => ({ type: e.type, path: e.path, productId: e.productId, productName: e.productName, query: e.query, results: e.results, source: e.source, at: e.at })) });
      }
      return res.status(400).json({ error: 'Unknown report' });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('track error:', error);
    return res.status(500).json({ error: 'Tracking error' });
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const dbClient = await getClient();
    const db = dbClient.db('tagsdb');
    const customers = db.collection('customers');
    const sales = db.collection('sales');
    const otps = db.collection('customerOTPs');

    const { module } = req.query;

    // ── AUTH MODULE ───────────────────────────────────────────────────────────
    if (module === 'auth') {
      const { action } = req.query;

      // ── REGISTER ──────────────────────────────────────────────────────────
      if (action === 'register' && req.method === 'POST') {
        const { name, phone, email, address, password } = req.body;
        if (!name || !phone) return res.status(400).json({ error: 'Name and phone are required' });
        if (!password || password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });

        const existing = await customers.findOne({ phone });
        if (existing?.passwordHash) return res.status(409).json({ error: 'Account already exists. Please login.' });

        const passwordHash = await bcrypt.hash(password, 10);

        let customerId;
        if (existing) {
          await customers.updateOne({ phone }, { $set: { name, email: email || '', address: address || '', passwordHash, updatedAt: new Date() } });
          customerId = existing._id.toString();
        } else {
          const result = await customers.insertOne({
            name, phone, email: email || '', address: address || '',
            whatsapp: phone, tags: [], passwordHash,
            createdAt: new Date(), updatedAt: new Date(),
          });
          customerId = result.insertedId.toString();
        }

        const token = jwt.sign({ customerId, phone, name }, JWT_SECRET, { expiresIn: '30d' });
        return res.status(201).json({ success: true, token, customer: { customerId, name, phone, email: email || '', address: address || '' } });
      }

      // ── LOGIN WITH PASSWORD ────────────────────────────────────────────────
      if (action === 'login' && req.method === 'POST') {
        const { phone, password } = req.body;
        if (!phone || !password) return res.status(400).json({ error: 'Phone and password required' });

        const customer = await customers.findOne({ phone });
        if (!customer) return res.status(404).json({ error: 'No account found for this phone number.' });
        if (!customer.passwordHash) return res.status(400).json({ error: 'This account uses OTP login. Please use Email OTP.' });

        const valid = await bcrypt.compare(password, customer.passwordHash);
        if (!valid) return res.status(401).json({ error: 'Incorrect password.' });

        const token = jwt.sign({ customerId: customer._id.toString(), phone: customer.phone, name: customer.name }, JWT_SECRET, { expiresIn: '30d' });
        return res.status(200).json({ success: true, token, customer: { customerId: customer._id.toString(), name: customer.name, phone: customer.phone, email: customer.email || '', address: customer.address || '' } });
      }

      // ── SEND OTP ──────────────────────────────────────────────────────────
      if (action === 'send-otp' && req.method === 'POST') {
        const { email, phone } = req.body;
        if (!email) return res.status(400).json({ error: 'Email is required for OTP login.' });

        // Find customer by phone or email
        const customer = await customers.findOne({ $or: [{ phone }, { email }] });
        if (!customer) return res.status(404).json({ error: 'No account found. Please register first.' });
        if (!customer.email) return res.status(400).json({ error: 'No email on this account. Please use password login.' });

        // Generate 6-digit OTP
        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

        // Store OTP (replace any existing)
        await otps.updateOne(
          { customerId: customer._id.toString() },
          { $set: { customerId: customer._id.toString(), otp, expiresAt, createdAt: new Date() } },
          { upsert: true }
        );

        const sent = await sendOTPEmail(customer.email, otp, customer.name);
        if (!sent) {
          // Return OTP in dev mode if email fails (remove in production)
          if (process.env.NODE_ENV === 'development') {
            return res.status(200).json({ success: true, devOtp: otp, message: 'Email not configured — OTP returned for dev.' });
          }
          return res.status(500).json({ error: 'Failed to send OTP email. Please try password login.' });
        }

        return res.status(200).json({ success: true, message: `OTP sent to ${customer.email}` });
      }

      // ── VERIFY OTP ────────────────────────────────────────────────────────
      if (action === 'verify-otp' && req.method === 'POST') {
        const { phone, email, otp } = req.body;
        if (!otp) return res.status(400).json({ error: 'OTP is required' });

        const customer = await customers.findOne({ $or: [{ phone }, { email }] });
        if (!customer) return res.status(404).json({ error: 'Account not found.' });

        const otpRecord = await otps.findOne({ customerId: customer._id.toString() });
        if (!otpRecord) return res.status(400).json({ error: 'No OTP requested. Please request a new one.' });
        if (new Date() > new Date(otpRecord.expiresAt)) return res.status(400).json({ error: 'OTP has expired. Please request a new one.' });
        if (otpRecord.otp !== otp) return res.status(400).json({ error: 'Incorrect OTP.' });

        // Delete OTP after use
        await otps.deleteOne({ customerId: customer._id.toString() });

        const token = jwt.sign({ customerId: customer._id.toString(), phone: customer.phone, name: customer.name }, JWT_SECRET, { expiresIn: '30d' });
        return res.status(200).json({ success: true, token, customer: { customerId: customer._id.toString(), name: customer.name, phone: customer.phone, email: customer.email || '', address: customer.address || '' } });
      }

      // ── VERIFY TOKEN ──────────────────────────────────────────────────────
      if (action === 'verify' && req.method === 'GET') {
        const authHeader = req.headers.authorization;
        if (!authHeader) return res.status(401).json({ valid: false });
        const token = authHeader.replace('Bearer ', '');
        try {
          const decoded = jwt.verify(token, JWT_SECRET);
          const customer = await customers.findOne({ _id: new ObjectId(decoded.customerId) });
          if (!customer) return res.status(401).json({ valid: false });
          return res.status(200).json({ valid: true, customer: { customerId: customer._id.toString(), name: customer.name, phone: customer.phone, email: customer.email || '', address: customer.address || '' } });
        } catch {
          return res.status(401).json({ valid: false });
        }
      }

      return res.status(400).json({ error: 'Invalid auth action' });
    }

    // ── VISITOR TRACKING ────────────────────────────────────────────────────────────
    if (module === 'track') return handleTrack(req, res, db);

    if (module === 'orders') {
      const ordersCol = db.collection('orders');
      const cashFlow = db.collection('cashFlow');
      const driverLoc = db.collection('driverLocations');

      if (req.method === 'GET') {
        const { customerId, orderId: oid, action, id } = req.query;

        // ── Driver location for customer tracking map ────────────────────────
        if (action === 'location' && oid) {
          const loc = await driverLoc.findOne({ orderId: oid });
          if (!loc) return res.status(404).json({ error: 'No location yet' });
          return res.status(200).json({ lat: loc.lat, lng: loc.lng, updatedAt: loc.updatedAt });
        }

        // ── Single order by _id (TrackOrder + DriverDeliver pages) ──────────
        if (id) {
          let order = null;
          try { order = await ordersCol.findOne({ _id: new ObjectId(id) }); } catch {}
          if (!order) order = await ordersCol.findOne({ orderId: id });
          if (!order) return res.status(404).json({ error: 'Order not found' });
          return res.status(200).json(order);
        }

        const filter = {};
        if (customerId) filter.customerId = customerId;
        if (oid) filter.orderId = oid;
        const allOrders = await ordersCol.find(filter).sort({ createdAt: -1 }).toArray();
        return res.status(200).json({ orders: allOrders, total: allOrders.length });
      }

      if (req.method === 'POST') {
        const {
          orderId, customerName, customerPhone, customerEmail,
          deliveryAddress, items, totalAmount, status,
          paymentMethod, courierCharge, itemsTotal, addressLine,
          deliveryCity, deliveryState, deliveryPincode,
          estimatedDeliveryFrom, estimatedDeliveryTo,
        } = req.body;
        if (!customerPhone || !items?.length) {
          return res.status(400).json({ error: 'Phone and items required' });
        }

        // ── Checkout rules, enforced here too so they cannot be bypassed from the browser ──
        const itemsSum = items.reduce((sum, i) => sum + (Number(i.price) || 0) * (Number(i.quantity) || 1), 0);
        if (paymentMethod === 'cod') {
          const inUdaipur = String(deliveryCity || '').toLowerCase().includes(COD_RULES.city)
            && String(deliveryPincode || '').startsWith(COD_RULES.pinPrefix);
          if (!inUdaipur) return res.status(400).json({ error: 'Cash on Delivery is only available in Udaipur. Please pay in advance for other locations.' });
          if (itemsSum < COD_RULES.minOrder) return res.status(400).json({ error: `Cash on Delivery needs an order of ₹${COD_RULES.minOrder} or more.` });
        }

        // ── Stock check (stock itself is still deducted on delivery, as before) ──
        {
          const inventoryCol = db.collection('inventory');
          for (const it of items) {
            if (!it.productId) continue;
            const inv = await inventoryCol.findOne({ productId: it.productId });
            if (inv && inv.trackInventory !== false && inv.availableStock != null && inv.availableStock < (Number(it.quantity) || 1)) {
              const left = Math.max(0, inv.availableStock);
              return res.status(409).json({ error: `Sorry, only ${left} of "${it.productName || it.name || 'an item'}" ${left === 1 ? 'is' : 'are'} in stock. Please reduce the quantity.` });
            }
          }
        }

        const cu = await customers.findOneAndUpdate(
          { phone: customerPhone },
          {
            $set: { name: customerName, email: customerEmail || '', address: addressLine || deliveryAddress || '', updatedAt: new Date() },
            $setOnInsert: { phone: customerPhone, tags: [], createdAt: new Date() },
          },
          { upsert: true, returnDocument: 'after' }
        );
        const customerId = (cu._id || cu.value?._id)?.toString();

        const result = await ordersCol.insertOne({
          orderId: orderId || `TAGSORD-${Date.now()}`,
          customerId, customerName, customerPhone,
          customerEmail: customerEmail || '',
          deliveryAddress: deliveryAddress || '',
          deliveryCity: deliveryCity || '', deliveryState: deliveryState || '', deliveryPincode: deliveryPincode || '',
          items, totalAmount: Number(totalAmount) || 0,
          // New checkout fields. COD orders get paymentMode 'cod' so the driver flow collects the cash on delivery;
          // advance-payment orders keep no paymentMode, so they are confirmed as paid/partial in the Orders tab as before.
          paymentMethod: paymentMethod === 'cod' ? 'cod' : 'advance',
          ...(paymentMethod === 'cod' ? { paymentMode: 'cod' } : {}),
          itemsTotal: Number(itemsTotal) || itemsSum,
          courierCharge: courierCharge === null || courierCharge === undefined ? null : Number(courierCharge) || 0,
          estimatedDeliveryFrom: estimatedDeliveryFrom ? new Date(estimatedDeliveryFrom) : null,
          estimatedDeliveryTo: estimatedDeliveryTo ? new Date(estimatedDeliveryTo) : null,
          status: status || 'pending',
          createdAt: new Date(), updatedAt: new Date(),
        });

        // Sync to sales collection so Sales module stays in sync
        // NOTE: stock is NOT deducted here — it is deducted when marked 'delivered'
        // This is the correct flow for WhatsApp orders (confirm first, deduct on delivery)
        await sales.insertOne({
          saleNumber: orderId || `SALE-${Date.now().toString().slice(-6)}`,
          orderId: orderId || result.insertedId.toString(),
          customerId,
          customerName, customerPhone,
          customerEmail: customerEmail || '',
          customerAddress: deliveryAddress || '',
          items: items.map(i => ({
            productId: i.productId || '',
            productName: i.productName || i.name || '',
            category: i.category || '',
            quantity: Number(i.quantity) || 1,
            price: Number(i.price) || 0,
            totalPrice: (Number(i.quantity) || 1) * (Number(i.price) || 0),
          })),
          subtotal: Number(totalAmount) || 0,
          discountAmount: 0, taxAmount: 0,
          totalAmount: Number(totalAmount) || 0,
          paymentMode: 'whatsapp',
          status: 'pending',
          notes: '',
          date: new Date(), createdAt: new Date(), updatedAt: new Date(),
        });

        // Send order placed email
        const newOrderId = orderId || result.insertedId.toString();
        if (customerEmail) {
          const trackUrl = `${process.env.VITE_APP_URL || 'https://ta-gs.online'}/track/${result.insertedId}`;
          sendOrderEmail(customerEmail, customerName, 'placed', {
            orderId: newOrderId, items, totalAmount, deliveryAddress, trackUrl,
          }).catch(() => {});
        }

        return res.status(201).json({ success: true, _id: result.insertedId, customerId, orderId: newOrderId });
      }

      if (req.method === 'PUT') {
        const {
          id, status, notes, deliveryDate, whatsappMessage,
          paymentMode, amountCollected, collectedBy, collectorName,
          action, lat, lng, driverName, cashCollected, paymentCollectedMode,
          amountReceived, receivedMode, reference, courierCharge,
        } = req.body;
        if (!id) return res.status(400).json({ error: 'ID required' });

        // ── Driver saves GPS location ────────────────────────────────────────
        if (action === 'save_location') {
          if (!lat || !lng) return res.status(400).json({ error: 'lat and lng required' });
          let order = null;
          try { order = await ordersCol.findOne({ _id: new ObjectId(id) }); } catch {}
          if (!order) order = await ordersCol.findOne({ orderId: id });
          const locationKey = order?.orderId || id;
          await driverLoc.updateOne(
            { orderId: locationKey },
            { $set: { orderId: locationKey, lat: Number(lat), lng: Number(lng), updatedAt: new Date() } },
            { upsert: true }
          );
          return res.status(200).json({ success: true });
        }

        // ── ADVANCE PAYMENT RECEIVED (admin confirms the customer's advance payment) ─────────
        // For advance-payment orders (outside Udaipur / under the COD minimum). Records the money in Cash Flow,
        // adds the courier charge to the order total, and marks the order PAID so the normal confirm / dispatch /
        // delivery steps follow — and nobody tries to collect cash again at delivery.
        if (action === 'advance_received') {
          const advOrder = await ordersCol.findOne({ _id: new ObjectId(id) });
          if (!advOrder) return res.status(404).json({ error: 'Order not found' });
          if (advOrder.paymentMethod !== 'advance') return res.status(400).json({ error: 'This is not an advance-payment order.' });
          if (advOrder.advanceReceived) return res.status(400).json({ error: 'The advance payment was already recorded for this order.' });
          if (['cancelled', 'delivered'].includes(advOrder.status)) return res.status(400).json({ error: `This order is already ${advOrder.status}.` });

          const itemsAmt = Number(advOrder.itemsTotal) || (advOrder.items || []).reduce((t, i) => t + (Number(i.price) || 0) * (Number(i.quantity) || 1), 0);
          const courier = Number(courierCharge);
          if (courierCharge === undefined || courierCharge === null || courierCharge === '' || !Number.isFinite(courier) || courier < 0) {
            return res.status(400).json({ error: 'Enter the courier charge first (0 if there is none).' });
          }
          const newTotal = Math.round((itemsAmt + courier) * 100) / 100;
          const received = Number(amountReceived);
          if (!Number.isFinite(received) || received < newTotal - 0.5) {
            return res.status(400).json({ error: `The advance payment must cover the full amount of ₹${newTotal.toFixed(2)} (items ₹${itemsAmt.toFixed(2)} + courier ₹${courier.toFixed(2)}).` });
          }
          const payVia = ['upi', 'bank', 'cash'].includes(receivedMode) ? receivedMode : 'upi';
          const orderLabel = advOrder.orderId || id;

          await cashFlow.insertOne({
            type: 'income', category: 'sales', amount: received,
            description: `Advance payment received – Order ${orderLabel} (${advOrder.customerName})${reference ? ` · Ref: ${String(reference).slice(0, 60)}` : ''}`,
            referenceId: id, referenceType: 'order_advance', paymentMode: payVia,
            orderId: orderLabel, date: new Date(), createdAt: new Date(),
          });

          await ordersCol.updateOne({ _id: new ObjectId(id) }, { $set: {
            courierCharge: courier, totalAmount: newTotal,
            advanceReceived: true,
            advancePayment: { amount: received, mode: payVia, reference: reference ? String(reference).slice(0, 80) : '', receivedAt: new Date() },
            paymentMode: 'already_paid',   // not a COD mode, so the driver/admin never collects cash for this order
            paymentStatus: 'paid', paidAmount: received,
            updatedAt: new Date(),
          } });

          // keep the sales record in step (it was created when the order was placed)
          if (advOrder.orderId) {
            await sales.updateOne({ orderId: advOrder.orderId }, { $set: { totalAmount: newTotal, paymentMode: 'online', paymentStatus: 'paid', updatedAt: new Date() } });
          }
          return res.status(200).json({ success: true, totalAmount: newTotal });
        }

        // ── Driver marks delivered (DriverDeliver page) ──────────────────────
        if (action === 'complete_delivery') {
          let order = null;
          try { order = await ordersCol.findOne({ _id: new ObjectId(id) }); } catch {}
          if (!order) order = await ordersCol.findOne({ orderId: id });
          if (!order) return res.status(404).json({ error: 'Order not found' });
          const locationKey = order?.orderId || id;
          const isCOD = ['cod', 'cash', 'whatsapp'].includes((order.paymentMode || '').toLowerCase());
          const paidAmt = Number(order.paidAmount || order.amountCollected || 0);
          const totalAmt = Number(order.totalAmount || 0);
          const cashDue = isCOD ? totalAmt : Math.max(0, totalAmt - paidAmt);
          const collectedAmt = Number(cashCollected || cashDue || 0);
          const collectMode = paymentCollectedMode || 'cash';
          const delivFields = {
            status: 'delivered', deliveredAt: new Date(), updatedAt: new Date(),
            paymentMode: collectMode, amountCollected: collectedAmt,
            collectedBy: 'delivery_boy', collectorName: driverName || '',
            paymentStatus: cashDue > 0 ? 'collected' : 'paid',
          };
          if (order.items?.length) {
            const inventoryCol = db.collection('inventory');
            const stockMovements = db.collection('stockMovements');
            let totalCOGS = 0;
            for (const item of order.items) {
              if (!item.productId) continue;
              const inv = await inventoryCol.findOne({ productId: item.productId });
              if (inv?.costPrice > 0) totalCOGS += inv.costPrice * (Number(item.quantity) || 1);
            }
            if (totalCOGS > 0) {
              await cashFlow.insertOne({
                type: 'expense', category: 'cogs', amount: totalCOGS,
                description: `Cost of goods – Order ${order.orderId || id}`,
                referenceId: id, referenceType: 'order_cogs',
                date: new Date(), createdAt: new Date(),
              });
            }
            for (const item of order.items) {
              if (!item.productId) continue;
              const qty = Number(item.quantity) || 1;
              const invDoc = await inventoryCol.findOne({ productId: item.productId, trackInventory: true });
              if (!invDoc) continue;
              await inventoryCol.updateOne(
                { productId: item.productId, trackInventory: true },
                { $inc: { availableStock: -qty, currentStock: -qty } }
              );
              await stockMovements.insertOne({
                productId: item.productId, productName: item.name || item.productName || '',
                type: 'sale', quantityChange: -qty,
                reason: `Order delivered – ${order.orderId || id}`,
                referenceId: id, referenceType: 'order_delivery',
                date: new Date(), createdAt: new Date(),
              });
            }
          }
          await ordersCol.updateOne({ _id: order._id }, { $set: delivFields });
          if (order.orderId) {
            await sales.updateOne({ orderId: order.orderId }, { $set: { status: 'delivered', deliveredAt: new Date(), updatedAt: new Date() } });
          }
          await driverLoc.deleteOne({ orderId: locationKey });
          // ── Write delivery_collection so Settle button appears on dashboard ─
          if (collectedAmt > 0) {
            await cashFlow.insertOne({
              type: 'income',
              category: 'delivery_collection',
              amount: collectedAmt,
              description: `Cash collected – Order ${order.orderId || id} (${order.customerName})`,
              paymentMode: collectMode,
              collectedBy: 'delivery_boy',
              collectorName: driverName || '',
              orderId: order.orderId || id,
              referenceId: id,
              referenceType: 'order_delivery',
              date: new Date(),
              createdAt: new Date(),
            });
          }
          // ── EMAIL: delivered ──────────────────────────────────────────────
          if (order.customerEmail) {
            sendOrderEmail(order.customerEmail, order.customerName, 'delivered', {
              orderId: order.orderId || id,
              items: order.items || [],
              totalAmount: order.totalAmount,
              deliveryAddress: order.deliveryAddress || '',
            }).catch(() => {});
          }
          const waServerUrl = process.env.WA_SERVER_URL;
          if (waServerUrl && order.customerPhone) {
            const phone = order.customerPhone.replace(/[^0-9]/g, '');
            const custMsg = cashDue > 0
              ? `✅ Hello ${order.customerName}! Your order *${order.orderId}* has been delivered.\n\n💰 Cash collected: ₹${collectedAmt.toLocaleString('en-IN')}\n\nThank you for shopping with TAGS! 🛍️`
              : `✅ Hello ${order.customerName}! Your order *${order.orderId}* has been delivered.\n\nThank you for shopping with TAGS! 🛍️`;
            fetch(`${waServerUrl}/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone, message: custMsg }) }).catch(() => {});
          }
          if (waServerUrl && process.env.ADMIN_WHATSAPP_NUMBER) {
            const adminMsg = cashDue > 0
              ? `🚚 *Delivery Confirmed*\n\nOrder: *${order.orderId}*\nCustomer: ${order.customerName}\nDriver: ${driverName || 'Driver'}\n\n💵 *Collect ₹${collectedAmt.toLocaleString('en-IN')} from driver*\nMode: ${collectMode}`
              : `🚚 *Delivery Confirmed*\n\nOrder: *${order.orderId}*\nCustomer: ${order.customerName}\nDriver: ${driverName || 'Driver'}\n\n✅ Fully paid in advance.`;
            fetch(`${waServerUrl}/send`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: process.env.ADMIN_WHATSAPP_NUMBER, message: adminMsg }) }).catch(() => {});
          }
          if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
            try {
              const webpush = await import('web-push');
              webpush.default.setVapidDetails(`mailto:${process.env.ADMIN_EMAIL || 'admin@yourdomain.com'}`, process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
              const allSubs = await db.collection('pushSubscriptions').find({ adminId: { $not: /^driver-/ } }).toArray();
              const pushBody = cashDue > 0 ? `Collect ₹${collectedAmt.toLocaleString('en-IN')} from ${driverName || 'driver'} (${collectMode})` : `Order delivered to ${order.customerName}. Fully paid.`;
              const payload = JSON.stringify({ title: `🚚 Delivered: ${order.orderId}`, body: pushBody, orderId: id });
              await Promise.allSettled(allSubs.map(sub => webpush.default.sendNotification(sub.subscription, payload).catch(() => {})));
            } catch (e) { console.error('Push error:', e.message); }
          }
          return res.status(200).json({ success: true, message: 'Delivery confirmed' });
        }

        const updateFields = { updatedAt: new Date() };
        if (status !== undefined) updateFields.status = status;
        if (notes !== undefined) updateFields.notes = notes;
        if (deliveryDate !== undefined) updateFields.deliveryDate = deliveryDate;
        if (whatsappMessage !== undefined) updateFields.whatsappMessage = whatsappMessage;

        // ── CONFIRM: write cashFlow immediately for online/already_paid orders ──
        // Logic: money is received at time of confirmation, not at delivery
        if (status === 'confirmed') {
          const confirmOrder = await ordersCol.findOne({ _id: new ObjectId(id) });
          if (confirmOrder) {
            const confirmPayMode = paymentMode || confirmOrder.paymentMode;
            const isOnlinePaid = confirmPayMode === 'already_paid' || confirmPayMode === 'online' || confirmPayMode === 'upi' || confirmPayMode === 'card';
            if (isOnlinePaid) {
              const confirmAmount = Number(amountCollected) || confirmOrder.totalAmount || 0;
              if (confirmAmount > 0 && !confirmOrder.advanceReceived) { // advance orders were already booked when the payment was recorded
                await cashFlow.insertOne({
                  type: 'income',
                  category: 'sales',
                  amount: confirmAmount,
                  description: `Online payment confirmed – Order ${confirmOrder.orderId || id} (${confirmOrder.customerName})`,
                  referenceId: id,
                  referenceType: 'order_confirmed',
                  paymentMode: confirmPayMode,
                  orderId: confirmOrder.orderId || id,
                  date: new Date(),
                  createdAt: new Date(),
                });
              }
              updateFields.paymentStatus = 'paid';
              updateFields.paymentMode = confirmPayMode;
            }
          }
        }
        // ── END CONFIRM CASHFLOW ──────────────────────────────────────────────

        // ── EMAIL: confirmed ─────────────────────────────────────────────────
        if (status === 'confirmed') {
          const confirmOrder = await ordersCol.findOne({ _id: new ObjectId(id) });
          const emailTo = confirmOrder?.customerEmail;
          if (emailTo) {
            const trackUrl = `${process.env.VITE_APP_URL || 'https://ta-gs.online'}/track/${id}`;
            sendOrderEmail(emailTo, confirmOrder.customerName, 'confirmed', {
              orderId: confirmOrder.orderId || id,
              items: confirmOrder.items || [],
              totalAmount: confirmOrder.totalAmount,
              deliveryAddress: confirmOrder.deliveryAddress || '',
              trackUrl,
            }).catch(() => {});
          }
        }

        // ── DELIVERY: deduct stock + COGS only (no cashFlow for COD) ────────
        if (status === 'delivered') {
          updateFields.deliveredAt = new Date();
          if (paymentMode !== undefined) updateFields.paymentMode = paymentMode;
          if (amountCollected !== undefined) updateFields.amountCollected = Number(amountCollected) || 0;
          if (collectedBy !== undefined) updateFields.collectedBy = collectedBy;
          if (collectorName !== undefined) updateFields.collectorName = collectorName || null;
          updateFields.paymentStatus = paymentMode === 'already_paid' ? 'paid' : 'collected';

          const deliveredOrder = await ordersCol.findOne({ _id: new ObjectId(id) });
          if (deliveredOrder?.customerEmail) {
            sendOrderEmail(deliveredOrder.customerEmail, deliveredOrder.customerName, 'delivered', {
              orderId: deliveredOrder.orderId || id,
              items: deliveredOrder.items || [],
              totalAmount: deliveredOrder.totalAmount,
              deliveryAddress: deliveredOrder.deliveryAddress || '',
            }).catch(() => {});
          }
          if (deliveredOrder) {
            // ── COD: do NOT write cashFlow here ─────────────────────────────
            // For COD orders, cash is physically with the collector (delivery boy / owner).
            // CashFlow income entry is written only when admin clicks "Settle"
            // and confirms cash has been received. This keeps accounting accurate.
            // For already_paid/online orders, cashFlow was written on Confirm — skip here too.
            // ────────────────────────────────────────────────────────────────

            // Record COGS as expense using costPrice from inventory
            if (deliveredOrder.items?.length) {
              const inventoryCol = db.collection('inventory');
              let totalCOGS = 0;
              for (const item of deliveredOrder.items) {
                if (!item.productId) continue;
                const inv = await inventoryCol.findOne({ productId: item.productId });
                if (inv && inv.costPrice && inv.costPrice > 0) {
                  totalCOGS += inv.costPrice * (Number(item.quantity) || 1);
                }
              }
              if (totalCOGS > 0) {
                await cashFlow.insertOne({
                  type: 'expense',
                  category: 'cogs',
                  amount: totalCOGS,
                  description: `Cost of goods – Order ${deliveredOrder.orderId || id}`,
                  referenceId: id,
                  referenceType: 'order_cogs',
                  date: new Date(),
                  createdAt: new Date(),
                });
              }

              // ── REAL-TIME STOCK DEDUCTION ────────────────────────────────
              const stockMovements = db.collection('stockMovements');
              for (const item of deliveredOrder.items) {
                if (!item.productId) continue;
                const qty = Number(item.quantity) || 1;
                const invDoc = await inventoryCol.findOne({ productId: item.productId, trackInventory: true });
                if (!invDoc) continue;
                await inventoryCol.updateOne(
                  { productId: item.productId, trackInventory: true },
                  { $inc: { availableStock: -qty, currentStock: -qty } }
                );
                await stockMovements.insertOne({
                  productId: item.productId,
                  productName: item.name || item.productName || '',
                  type: 'sale',
                  quantityChange: -qty,
                  reason: `Order delivered – ${deliveredOrder.orderId || id}`,
                  referenceId: id,
                  referenceType: 'order_delivery',
                  date: new Date(),
                  createdAt: new Date(),
                });
              }
              // ── END STOCK DEDUCTION ────────────────────────────────────
            }
          }
        }

        await ordersCol.updateOne({ _id: new ObjectId(id) }, { $set: updateFields });

        // Sync status to sales collection
        if (status) {
          const order = await ordersCol.findOne({ _id: new ObjectId(id) });
          if (order?.orderId) {
            const salesSync = { status, updatedAt: new Date() };
            if (status === 'delivered' && paymentMode) {
              salesSync.paymentMode = paymentMode === 'already_paid' ? 'online' : paymentMode;
              salesSync.paymentStatus = paymentMode === 'already_paid' ? 'paid' : 'collected';
            }
            await sales.updateOne({ orderId: order.orderId }, { $set: salesSync });
          }
        }

        return res.status(200).json({ success: true });
      }

      if (req.method === 'DELETE') {
        const { id } = req.body;
        if (!id) return res.status(400).json({ error: 'ID required' });
        const orderToDelete = await ordersCol.findOne({ _id: new ObjectId(id) });
        await ordersCol.deleteOne({ _id: new ObjectId(id) });
        if (orderToDelete) {
          const oid = orderToDelete.orderId || id;
          await sales.deleteOne({ $or: [{ orderId: oid }, { orderId: id }, { saleNumber: oid }] });
        }
        return res.status(200).json({ success: true });
      }

      return res.status(405).json({ error: 'Method not allowed' });
    }

    // ── CUSTOMERS (non-orders) ────────────────────────────────────────────────
    if (req.method === 'GET') {
      const { id, phone } = req.query;

      if (id) {
        const customer = await customers.findOne({ _id: new ObjectId(id) });
        if (!customer) return res.status(404).json({ error: 'Customer not found' });
        const customerSales = await sales.find({ customerId: id }).sort({ date: -1 }).toArray();
        const totalSpend = customerSales.reduce((s, sale) => s + (sale.totalAmount || 0), 0);
        return res.status(200).json({ ...customer, sales: customerSales, totalSpend, totalOrders: customerSales.length });
      }

      if (phone) {
        const customer = await customers.findOne({ phone });
        if (!customer) return res.status(404).json({ error: 'Customer not found' });
        const customerSales = await sales.find({ customerId: customer._id.toString() }).sort({ date: -1 }).toArray();
        const totalSpend = customerSales.reduce((s, sale) => s + (sale.totalAmount || 0), 0);
        return res.status(200).json({ ...customer, sales: customerSales, totalSpend, totalOrders: customerSales.length });
      }

      const allCustomers = await customers.find({}).sort({ createdAt: -1 }).toArray();

      const enriched = await Promise.all(allCustomers.map(async (c) => {
        const cid = c._id.toString();
        const customerSales = await sales.find({ customerId: cid }).toArray();
        const totalSpend = customerSales.reduce((s, sale) => s + (sale.totalAmount || 0), 0);
        const lastOrder = customerSales.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0];
        return {
          ...c,
          totalOrders: customerSales.length,
          totalSpend,
          lastOrderDate: lastOrder?.date || null,
          lastOrderAmount: lastOrder?.totalAmount || 0,
        };
      }));

      enriched.sort((a, b) => b.totalSpend - a.totalSpend);

      const totalCustomers = enriched.length;
      const totalRevenue = enriched.reduce((s, c) => s + c.totalSpend, 0);
      const repeatCustomers = enriched.filter(c => c.totalOrders > 1).length;

      return res.status(200).json({
        customers: enriched,
        summary: { totalCustomers, totalRevenue, repeatCustomers }
      });
    }

    if (req.method === 'POST') {
      const { name, phone, whatsapp, email, address, notes } = req.body;
      if (!name || !phone) return res.status(400).json({ error: 'Name and phone are required' });

      const existing = await customers.findOne({ phone });
      if (existing) {
        await customers.updateOne(
          { phone },
          { $set: { name, whatsapp: whatsapp || existing.whatsapp || phone, email: email || existing.email, address: address || existing.address, notes: notes || existing.notes, updatedAt: new Date() } }
        );
        return res.status(200).json({ success: true, _id: existing._id, updated: true });
      }

      const result = await customers.insertOne({
        name, phone,
        whatsapp: whatsapp || phone,
        email: email || '',
        address: address || '',
        notes: notes || '',
        tags: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      return res.status(201).json({ success: true, _id: result.insertedId, created: true });
    }

    if (req.method === 'PUT') {
      const { id, ...data } = req.body;
      if (!id) return res.status(400).json({ error: 'ID required' });
      delete data._id;
      data.updatedAt = new Date();
      await customers.updateOne({ _id: new ObjectId(id) }, { $set: data });
      return res.status(200).json({ success: true });
    }

    if (req.method === 'DELETE') {
      const { id } = req.body;
      if (!id) return res.status(400).json({ error: 'ID required' });
      await customers.deleteOne({ _id: new ObjectId(id) });
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('Customers API error:', error);
    return res.status(500).json({ error: 'Database error', details: error.message });
  }
}
