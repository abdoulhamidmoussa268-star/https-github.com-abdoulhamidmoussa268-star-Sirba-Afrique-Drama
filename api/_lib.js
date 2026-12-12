'use strict';
/* Bibliothèque serveur SIRBA / SasPay. Exécutée uniquement sur Vercel (jamais dans le navigateur).
   Les secrets viennent des variables d'environnement : SASPAY_API_KEY, SASPAY_WEBHOOK_SECRET, APP_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. */
const crypto = require('crypto');
const SASPAY_HOSTS = { sandbox: 'https://sandbox-api.saspay.me/api/v1', production: 'https://api.saspay.me/api/v1' };
const ANON_DEFAULT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFsZHhhdnRyb2tiZnh3anBkdHd4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0NjM4NzIsImV4cCI6MjExMjAzOTg3Mn0.oUs_nR3K2mHDARu_rXLZrNFil09ya_7d07b3iByp_Yw';
const env = () => ({
  key: process.env.SASPAY_API_KEY || '', whs: process.env.SASPAY_WEBHOOK_SECRET || '',
  mode: process.env.SASPAY_ENV === 'production' ? 'production' : 'sandbox',
  app: (process.env.APP_URL || '').replace(/\/$/, ''),
  sb: (process.env.SUPABASE_URL || 'https://aldxavtrokbfxwjpdtwx.supabase.co').replace(/\/$/, ''),
  srv: process.env.SUPABASE_SERVICE_ROLE_KEY || '', anon: process.env.SUPABASE_ANON_KEY || ANON_DEFAULT,
  fee: process.env.SASPAY_FEE_MODE === 'ADD_ON' ? 'ADD_ON' : 'DEDUCTED',
  checkout: process.env.SASPAY_ENABLE_CHECKOUT === '1'
});
const keyMode = key => key.startsWith('sk_test_') ? 'sandbox' : key.startsWith('sk_live_') ? 'production' : 'unknown';
const send = (res, code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); };
const readRaw = async req => {
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  if (typeof req.body === 'string') return req.body;
  const chunks = []; for await (const c of req) chunks.push(Buffer.from(c)); return Buffer.concat(chunks).toString('utf8');
};
const readJson = async req => { if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body; try { return JSON.parse(await readRaw(req) || '{}'); } catch (e) { return null; } };
const bearer = req => { const h = req.headers.authorization || ''; return /^Bearer\s+\S+$/i.test(h) ? h.split(/\s+/)[1] : null; };
const num = v => { if (v === undefined || v === null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

// --- Supabase (clé service : serveur uniquement)
async function sbFetch(path, opts = {}, token) {
  const e = env(); if (!e.srv && !token) throw new Error('SUPABASE_SERVICE_ROLE_KEY manquante');
  const r = await fetch(e.sb + path, { ...opts, headers: { apikey: token ? e.anon : e.srv, Authorization: 'Bearer ' + (token || e.srv), 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch (x) {}
  return { ok: r.ok, status: r.status, json: j };
}
const rpc = async (name, args) => { const r = await sbFetch('/rest/v1/rpc/' + name, { method: 'POST', body: JSON.stringify(args) }); if (!r.ok) { const err = new Error('rpc_' + name + '_' + r.status); err.detail = r.json; throw err; } return r.json; };
const userFromToken = async token => { if (!token) return null; const r = await sbFetch('/auth/v1/user', {}, token); return r.ok && r.json && r.json.id ? { id: r.json.id, email: r.json.email, meta: r.json.user_metadata || {} } : null; };
const isAdminToken = async token => { if (!token) return false; const r = await sbFetch('/rest/v1/rpc/is_admin', { method: 'POST', body: '{}' }, token); return r.ok && r.json === true; };
const getOrder = async (col, val) => { const r = await sbFetch('/rest/v1/orders?select=*&' + col + '=eq.' + encodeURIComponent(val) + '&limit=1'); return r.ok && r.json && r.json[0] || null; };

// --- SasPay (clé API : serveur uniquement)
async function saspay(method, path, body, idem) {
  const e = env(); if (!e.key) return { ok: false, status: 0, error: { code: 'not_configured', message: 'SASPAY_API_KEY manquante' } };
  if (keyMode(e.key) !== e.mode) return { ok: false, status: 0, error: { code: 'key_mode_mismatch', message: 'La clé SasPay ne correspond pas à l’environnement sélectionné.' } };
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(SASPAY_HOSTS[e.mode] + path, { method, signal: ctl.signal, headers: { Authorization: 'Bearer ' + e.key, 'Content-Type': 'application/json', ...(idem ? { 'Idempotency-Key': idem } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch (x) {}
    const fail = !r.ok || (j && j.success === false);
    const data = j && j.success === true ? j.data : j;
    const err = fail ? { code: (j && j.error && j.error.code) || 'http_' + r.status, message: (j && j.error && j.error.message) || (j && typeof j === 'object' ? Object.values(j).flat().join(' ').slice(0, 200) : 'Erreur') } : null;
    return { ok: !fail, status: r.status, data, error: err };
  } catch (x) { return { ok: false, status: 0, error: { code: 'network', message: x.name === 'AbortError' ? 'Délai dépassé' : 'Réseau indisponible' } }; }
  finally { clearTimeout(tm); }
}
const fmtAmount = n => { if (!Number.isFinite(n) || n <= 0) throw new Error('montant invalide'); return Math.trunc(n) + '.00'; };
const idemKey = (...parts) => { const h = crypto.createHash('sha256').update(parts.join('|')).digest('hex'); return [h.slice(0, 8), h.slice(8, 12), '4' + h.slice(13, 16), '8' + h.slice(17, 20), h.slice(20, 32)].join('-'); };

// --- Webhook : âge <= 300 s et HMAC SHA-256 sur `${timestamp}.${corps brut}`, comparaison en temps constant
function webhookIsValid(raw, signature, timestamp, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (!secret || !signature || !/^\d{9,12}$/.test(String(timestamp))) return false;
  if (Math.abs(nowSec - parseInt(timestamp, 10)) > 300) return false;
  const exp = crypto.createHmac('sha256', secret).update(timestamp + '.' + raw).digest('hex');
  const a = Buffer.from(exp), b = Buffer.from(String(signature).toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// --- Vérification d'un paiement + livraison (une seule fois, garantie par la base)
async function verifyPayment(pid) {
  const r = await saspay('GET', '/payments/' + encodeURIComponent(pid) + '/verify/');
  if (!r.ok) return { error: r.error, httpStatus: r.status };
  const d = r.data || {}, amounts = d.amounts || {};
  // La réponse SasPay peut exposer les montants à plat ou dans `amounts`.
  // `amount` est le montant demandé, pas le net encaissé.
  const amount = num(d.requested_amount ?? amounts.requested ?? d.amount);
  const charged = num(d.debited_amount ?? d.charged ?? amounts.charged);
  const net = num(d.net_amount ?? amounts.net);
  return { status: String(d.status || '').toUpperCase(), net, charged, amount, cur: String(d.currency || '').toUpperCase(), raw: d };
}
async function finalize(order, v) {
  if (v.error) return 'verify_error';
  if (v.status === 'SUCCESS') {
    if (!v.cur) return 'currency_missing';
    if (v.cur !== order.currency) return 'currency_mismatch';
    if (v.amount === null) return 'amount_missing';
    if (Math.abs(v.amount - Number(order.amount_xof)) > 0.001) return 'amount_mismatch';
    // Pas d'activation si SasPay ne donne pas le montant net : il sert au grand livre.
    if (v.charged === null || v.charged <= 0) return 'charged_amount_missing';
    if (v.charged + 0.001 < Number(order.amount_xof)) return 'charged_amount_mismatch';
    if (v.net === null || v.net <= 0) return 'net_amount_missing';
    if (v.net > v.charged || v.net > Number(order.amount_xof)) return 'net_amount_mismatch';
    return await rpc('confirm_payment', { ref: order.reference, pid: order.provider_payment_id, charged: v.charged, net: v.net, cur: v.cur, raw: { status: v.status, net_amount: v.net, charged: v.charged, amount: v.amount, currency: v.cur } });
  }
  if (v.status === 'FAILED') { await rpc('fail_payment', { ref: order.reference, st: 'failed' }); return 'failed'; }
  if (v.status === 'CANCELLED' || v.status === 'CANCELED') { await rpc('fail_payment', { ref: order.reference, st: 'cancelled' }); return 'cancelled'; }
  return 'pending';
}

// --- Normalisation défensive de /countries/ et /pricing/my-rates/ (structure exacte à confirmer en sandbox)
const asList = x => Array.isArray(x) ? x : (x && (x.results || x.data || x.items || x.rates || x.networks || x.countries)) || [];
function normalizeMethods(countries, rates) {
  const names = {}; asList(countries).forEach(c => { const k = String(c.code || c.iso2 || c.country_code || c.country || '').toUpperCase().slice(0, 2); if (k) names[k] = c.name || c.label || k; });
  const nets = asList(rates).map(i => ({ country: String(i.country || i.country_code || '').toUpperCase().slice(0, 2), network: String(i.network || i.network_code || i.code || i.slug || ''), label: String(i.network_name || i.name || i.label || i.network || ''), otp: !!i.otp_required, currency: String(i.currency || '').toUpperCase() })).filter(n => n.country.length === 2 && /^[a-z0-9_]{2,40}$/i.test(n.network));
  const seen = {}, out = []; nets.forEach(n => { const k = n.country + '|' + n.network; if (!seen[k]) { seen[k] = 1; out.push(n); } });
  const cs = [...new Set(out.map(n => n.country))].map(c => ({ code: c, name: names[c] || c })).sort((a, b) => a.name.localeCompare(b.name));
  return { countries: cs, networks: out };
}
const shape = x => { const l = asList(x); return { type: Array.isArray(x) ? 'array' : typeof x, topKeys: x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).slice(0, 12) : [], count: l.length, itemKeys: l[0] && typeof l[0] === 'object' ? Object.keys(l[0]).slice(0, 20) : [] }; };
module.exports = { env, keyMode, send, readRaw, readJson, bearer, num, sbFetch, rpc, userFromToken, isAdminToken, getOrder, saspay, fmtAmount, idemKey, webhookIsValid, verifyPayment, finalize, normalizeMethods, shape, asList };
