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
// Journal serveur : codes et contexte uniquement, jamais de secret, de corps brut,
// d'en-tête d'autorisation, de téléphone ou d'adresse e-mail.
const logDiag = (code, context) => { try { console.error(JSON.stringify({ sirba: 'payment', code, context: context || null, at: new Date().toISOString() })); } catch (e) {} };
// État de configuration sans jamais exposer une valeur secrète.
const configStatus = () => {
  const e = env();
  const missing = [];
  if (!e.key) missing.push('SASPAY_API_KEY');
  if (!e.whs) missing.push('SASPAY_WEBHOOK_SECRET');
  if (!e.app) missing.push('APP_URL');
  if (!e.srv) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!process.env.SUPABASE_URL) missing.push('SUPABASE_URL');
  return { configured: missing.length === 0, missing, keyMode: !e.key ? null : keyMode(e.key), environment: e.mode, environmentMatchesKey: !!e.key && keyMode(e.key) === e.mode, webhookSecretConfigured: !!e.whs, appUrlConfigured: !!e.app, supabaseUrlConfigured: !!process.env.SUPABASE_URL, serviceKeyConfigured: !!e.srv, feeMode: e.fee, checkoutEnabled: e.checkout, webhookUrl: (e.app || '') + '/api/saspay-webhook' };
};
const send = (res, code, obj) => { res.statusCode = code; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(obj)); };
const readRaw = async req => {
  // Corps brut exact, indispensable pour la signature HMAC du webhook :
  // on lit uniquement le flux brut de la requête Node, et on n'accède
  // absolument jamais à la propriété body de la requête, ni pour un
  // objet, ni pour une chaîne, ni pour un Buffer. Un corps déjà analysé
  // par la plateforme puis re-sérialisé ne restitue pas forcément les
  // octets signés par SasPay et casserait la vérification.
  // Si le flux brut n'est pas disponible, on lève une erreur explicite
  // plutôt que de retomber sur un corps analysé.
  if (!req || typeof req[Symbol.asyncIterator] !== 'function') {
    const err = new Error('Flux brut de la requête indisponible');
    err.code = 'raw_stream_unavailable';
    throw err;
  }
  const chunks = []; for await (const c of req) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks).toString('utf8');
};
// Lecture JSON des autres endpoints (jamais pour la signature du webhook) :
// le corps déjà analysé par la plateforme y est acceptable.
const readJson = async req => {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) { try { return JSON.parse(String(req.body) || '{}'); } catch (e) { return null; } }
  try { return JSON.parse(await readRaw(req) || '{}'); } catch (e) { return null; }
};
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

// Identifiant stocké pour un paiement hébergé : « cs:<id de session> ».
// D'après la documentation officielle SasPay, /payments/{id}/verify/ attend
// un identifiant de transaction, pas un identifiant de session. Pour un
// paiement hébergé, on interroge donc d'abord le statut de la session
// (GET /checkout-sessions/{session_id}/status/), puis, seulement si la
// session est PAID et la transaction SUCCESS, on vérifie la transaction
// (GET /payments/{transaction_id}/verify/) pour les montants et la devise.
// L'identifiant stocké « cs: » est conservé tel quel pour la RPC
// confirm_payment, qui exige l'égalité avec provider_payment_id
// (contrat base de données inchangé). Aucune activation sans SUCCESS.
const verifyId = pid => String(pid || '').startsWith('cs:') ? String(pid).slice(3) : String(pid || '');
const normalizeStatus = s => {
  const v = String(s || '').toUpperCase().trim();
  if (['SUCCESS', 'SUCCEEDED', 'COMPLETED', 'PAID', 'SUCCESSFUL'].includes(v)) return 'SUCCESS';
  if (['FAILED', 'FAILURE'].includes(v)) return 'FAILED';
  if (['CANCELLED', 'CANCELED', 'CANCELLED_BY_USER'].includes(v)) return 'CANCELLED';
  if (['PENDING', 'PROCESSING', 'AWAITING', 'AWAITING_PAYMENT', 'IN_PROGRESS'].includes(v)) return 'PENDING';
  return v || '';
};

// --- Vérification d'un paiement + livraison (une seule fois, garantie par la base)
// Vérifie une transaction SasPay par son identifiant de transaction :
// GET /payments/{transaction_id}/verify/ (statut, montants, devise).
async function verifyTransaction(id) {
  if (!id) return { error: { code: 'payment_id_missing', message: 'Identifiant de paiement manquant' }, httpStatus: 0, status: '' };
  const r = await saspay('GET', '/payments/' + encodeURIComponent(id) + '/verify/');
  if (!r.ok) return { error: r.error, httpStatus: r.status, status: '' };
  // Formes lues : réponse plate documentée (requested_amount,
  // debited_amount, net_amount, currency, status), enveloppe {success,data}
  // déjà déballée par saspay(), et variantes imbriquées défensives.
  let d = r.data || {};
  if (d && typeof d === 'object' && !d.status && d.data && typeof d.data === 'object') d = d.data;
  const inner = (d.payment && typeof d.payment === 'object') ? d.payment : (d.checkout_session && typeof d.checkout_session === 'object' ? d.checkout_session : d);
  const amounts = (inner.amounts && typeof inner.amounts === 'object') ? inner.amounts : {};
  const amount = num(inner.requested_amount ?? inner.requested ?? inner.total_amount ?? amounts.requested ?? amounts.requested_amount ?? amounts.total ?? inner.amount);
  const charged = num(inner.debited_amount ?? inner.charged_amount ?? inner.paid_amount ?? inner.charged ?? amounts.charged ?? amounts.charged_amount ?? amounts.debited);
  const net = num(inner.net_amount ?? inner.net ?? amounts.net ?? amounts.net_amount);
  const cur = String(inner.currency || inner.currency_code || amounts.currency || '').toUpperCase();
  const status = normalizeStatus(inner.status ?? inner.state ?? inner.payment_status ?? d.status);
  if (!status) return { error: { code: 'provider_status_missing', message: 'Réponse SasPay sans statut' }, httpStatus: r.status, status: '' };
  return { status, net, charged, amount, cur, raw: d, verifiedPid: id };
}
// Vérifie une session hébergée en deux temps, selon la documentation
// officielle : statut de session d'abord, transaction ensuite.
// La réponse du statut de session ne contient ni montant ni devise :
// elle ne peut donc jamais activer un abonnement à elle seule.
async function verifySession(sessionId) {
  if (!sessionId) return { error: { code: 'payment_id_missing', message: 'Identifiant de session manquant' }, httpStatus: 0, status: '' };
  const r = await saspay('GET', '/checkout-sessions/' + encodeURIComponent(sessionId) + '/status/');
  if (!r.ok) return { error: r.error, httpStatus: r.status, status: '' };
  let d = r.data || {};
  if (d && typeof d === 'object' && !d.status && d.data && typeof d.data === 'object') d = d.data;
  const sessionStatus = String(d.status || '').toUpperCase().trim();
  const txStatus = normalizeStatus(d.transaction_status);
  const txId = d.transaction_id ? String(d.transaction_id) : '';
  if (txStatus === 'FAILED') return { status: 'FAILED', sessionStatus, verifiedPid: txId || sessionId };
  if (txStatus === 'CANCELLED' || sessionStatus === 'CANCELLED' || sessionStatus === 'EXPIRED') return { status: 'CANCELLED', sessionStatus, verifiedPid: txId || sessionId };
  if (sessionStatus === 'PAID' && txStatus === 'SUCCESS') {
    if (!txId) return { error: { code: 'provider_transaction_missing', message: 'Session payée sans identifiant de transaction' }, httpStatus: r.status, status: '' };
    return verifyTransaction(txId);
  }
  if (sessionStatus === 'PENDING' || sessionStatus === 'PAID' || txStatus === 'PENDING') return { status: 'PENDING', sessionStatus, verifiedPid: txId || sessionId };
  if (!sessionStatus && !txStatus) return { error: { code: 'provider_status_missing', message: 'Réponse SasPay sans statut de session' }, httpStatus: r.status, status: '' };
  return { status: sessionStatus || txStatus, sessionStatus, verifiedPid: txId || sessionId };
}
async function verifyPayment(pid) {
  const raw = String(pid || '');
  if (raw.startsWith('cs:')) return verifySession(raw.slice(3));
  return verifyTransaction(raw);
}
async function finalize(order, v) {
  if (v.error) { logDiag('verify_error', (v.error && v.error.code) || 'verify_error'); return 'verify_error'; }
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
    try { return await rpc('confirm_payment', { ref: order.reference, pid: order.provider_payment_id, charged: v.charged, net: v.net, cur: v.cur, raw: { status: v.status, net_amount: v.net, charged: v.charged, amount: v.amount, currency: v.cur } }); }
    catch (x) { logDiag('confirm_rpc_error', 'confirm_payment'); return 'confirm_error'; }
  }
  if (v.status === 'FAILED') { try { await rpc('fail_payment', { ref: order.reference, st: 'failed' }); } catch (x) { logDiag('fail_rpc_error', 'fail_payment'); return 'fail_error'; } return 'failed'; }
  if (v.status === 'CANCELLED' || v.status === 'CANCELED') { try { await rpc('fail_payment', { ref: order.reference, st: 'cancelled' }); } catch (x) { logDiag('fail_rpc_error', 'fail_payment'); return 'fail_error'; } return 'cancelled'; }
  if (v.status === 'PENDING') return 'pending';
  // Statut inconnu : on ne marque rien, on ne livre rien, et le code renvoyé
  // permet un diagnostic au lieu d'une attente silencieuse.
  logDiag('status_unknown', 'verify_status');
  return 'status_unknown';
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
module.exports = { env, keyMode, send, readRaw, readJson, bearer, num, sbFetch, rpc, userFromToken, isAdminToken, getOrder, saspay, fmtAmount, idemKey, webhookIsValid, verifyPayment, verifySession, verifyTransaction, finalize, normalizeMethods, shape, asList, logDiag, configStatus, verifyId, normalizeStatus };
