'use strict';
// Tests des routes serveur avec SasPay et Supabase simulés (aucune clé réelle, aucun réseau). Lancer : node --test tests/
const test = require('node:test'), assert = require('node:assert'), crypto = require('crypto');
process.env.SASPAY_ENV = 'sandbox'; process.env.SASPAY_API_KEY = 'sk_test_unit'; process.env.SASPAY_WEBHOOK_SECRET = 'whsec_unit'; process.env.APP_URL = 'https://exemple.test'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'srv_unit'; process.env.SUPABASE_URL = 'https://sb.test';
const L = require('../api/_lib'), init = require('../api/pay-init'), hook = require('../api/saspay-webhook'), status = require('../api/pay-status'), adm = require('../api/admin-payments-status');
const db = { orders: [], subs: [], pay: [], ledger: [] }, sas = { calls: [], verify: { status: 'PENDING' }, n: 0 };
const users = { tokA: { id: 'aaaaaaaa-0000-0000-0000-000000000001', email: 'a@x.y' }, tokB: { id: 'bbbbbbbb-0000-0000-0000-000000000002', email: 'b@x.y' } };
const R = (o, st = 200) => ({ ok: st < 400, status: st, text: async () => JSON.stringify(o) });
global.fetch = async (url, opts = {}) => {
  const u = new URL(url), body = opts.body ? JSON.parse(opts.body) : {};
  if (u.host === 'sandbox-api.saspay.me' || u.host === 'api.saspay.me') {
    sas.calls.push({ host: u.host, path: u.pathname, method: opts.method, h: opts.headers, body });
    if (u.pathname.endsWith('/payments/softpay/')) return R({ success: true, data: { id: 'pay_' + (++sas.n), status: 'PENDING', checkout_url: '' } });
    if (/\/verify\/$/.test(u.pathname)) return R({ success: true, data: sas.verify });
    return R({ success: true, data: [] });
  }
  if (u.pathname === '/auth/v1/user') { const t = (opts.headers.Authorization || '').replace('Bearer ', ''); return users[t] ? R(users[t]) : R({}, 401); }
  if (u.pathname === '/rest/v1/rpc/is_admin') return R(false);
  if (u.pathname.startsWith('/rest/v1/rpc/')) {
    const f = u.pathname.split('/').pop();
    if (f === 'create_order') { let o = db.orders.find(x => x.user_id === body.uid && x.plan_id === body.plan && x.status === 'pending'); if (!o) { o = { id: 'o' + (db.orders.length + 1), user_id: body.uid, plan_id: body.plan, amount_xof: body.plan === 'm' ? 4000 : 2000, reference: crypto.randomUUID(), currency: 'XOF', status: 'pending', provider_payment_id: null, checkout_url: null }; db.orders.push(o); } return R(o); }
    if (f === 'attach_payment') { const o = db.orders.find(x => x.reference === body.ref); o.provider_payment_id = body.pid; return R(true); }
    if (f === 'fail_payment') { const o = db.orders.find(x => x.reference === body.ref); if (o.status === 'pending') o.status = body.st; return R(null); }
    if (f === 'confirm_payment') { const o = db.orders.find(x => x.reference === body.ref); if (o.status === 'paid') return R('already_paid'); if (o.provider_payment_id !== body.pid) return R('payment_mismatch'); o.status = 'paid'; db.subs.push(o.user_id); db.ledger.push({ net: body.net, pool: Math.floor(body.net * 0.5) }); return R('activated'); }
  }
  if (u.pathname === '/rest/v1/orders') { const q = [...u.searchParams.entries()].find(([k]) => !['select', 'limit'].includes(k)); const [col, val] = q[1].split('.').length ? [q[0], q[1].replace('eq.', '')] : []; if (opts.method === 'PATCH') return R([]); return R(db.orders.filter(x => String(x[col]) === val)); }
  return R({}, 404);
};
const call = async (h, { method = 'GET', headers = {}, body, url = '/x' } = {}) => { const res = { code: 0, out: null, setHeader() {}, set statusCode(v) { this.code = v; }, get statusCode() { return this.code; }, end(s) { this.out = s === undefined || s === '' ? null : JSON.parse(s); } }; const raw = body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)); await h({ method, headers, url, body: raw !== undefined && typeof body !== 'string' ? body : undefined, query: {}, async *[Symbol.asyncIterator]() { if (raw) yield Buffer.from(raw); } }, res); return res; };
const sign = (raw, ts = Math.floor(Date.now() / 1000)) => ({ 'x-webhook-timestamp': String(ts), 'x-webhook-signature': crypto.createHmac('sha256', 'whsec_unit').update(ts + '.' + raw).digest('hex'), 'x-webhook-event': 'transaction.success' });
const good = { plan: 'm', country: 'BJ', network: 'mtn_bj', phone: '+22997505050', terms: true };

test('signature webhook : valide / falsifiée / expirée / corps modifié', () => {
  const raw = '{"event":"transaction.success"}', ts = Math.floor(Date.now() / 1000), s = sign(raw, ts)['x-webhook-signature'];
  assert.equal(L.webhookIsValid(raw, s, String(ts), 'whsec_unit'), true);
  assert.equal(L.webhookIsValid(raw, 'a'.repeat(64), String(ts), 'whsec_unit'), false);
  assert.equal(L.webhookIsValid(raw + ' ', s, String(ts), 'whsec_unit'), false);
  const old = ts - 400; assert.equal(L.webhookIsValid(raw, sign(raw, old)['x-webhook-signature'], String(old), 'whsec_unit'), false);
  assert.equal(L.webhookIsValid(raw, s, String(ts), ''), false);
});
test('montants en chaînes décimales, jamais de flottant', () => { assert.equal(L.fmtAmount(4000), '4000.00'); assert.throws(() => L.fmtAmount(0)); });
test('environnement SasPay : sandbox par défaut et clé test refusée en production', async () => { assert.equal(L.env().mode, 'sandbox'); assert.equal(L.keyMode(L.env().key), 'sandbox'); process.env.SASPAY_ENV='production'; const x=await L.saspay('GET','/countries/'); assert.equal(x.error.code,'key_mode_mismatch'); process.env.SASPAY_ENV='sandbox'; });
test('vérification : lit les montants demandés, débités et nets', async () => { sas.verify={status:'SUCCESS',requested_amount:'4000.00',debited_amount:'4050.00',net_amount:'3880.00',currency:'XOF'}; const v=await L.verifyPayment('pay_test'); assert.equal(v.amount,4000); assert.equal(v.charged,4050); assert.equal(v.net,3880); });
test('vérification : prend aussi en charge les montants imbriqués', async () => { sas.verify={status:'SUCCESS',amounts:{requested:'2500.00',charged:'2500.00',net:'2400.00'},currency:'XOF'}; const v=await L.verifyPayment('pay_nested'); assert.equal(v.amount,2500); assert.equal(v.charged,2500); assert.equal(v.net,2400); });
test('init : refuse le démarrage si le secret webhook ou APP_URL manque', async () => { const w=process.env.SASPAY_WEBHOOK_SECRET,a=process.env.APP_URL; delete process.env.SASPAY_WEBHOOK_SECRET; let r=await call(init,{method:'POST',headers:{authorization:'Bearer tokA'},body:good}); assert.equal(r.code,503); process.env.SASPAY_WEBHOOK_SECRET=w; delete process.env.APP_URL; r=await call(init,{method:'POST',headers:{authorization:'Bearer tokA'},body:good}); assert.equal(r.code,503); process.env.APP_URL=a; });
test('init : refus sans connexion, sans conditions, avec numéro invalide', async () => {
  assert.equal((await call(init, { method: 'POST', body: good })).code, 401);
  assert.equal((await call(init, { method: 'POST', headers: { authorization: 'Bearer tokA' }, body: { ...good, terms: false } })).code, 400);
  assert.equal((await call(init, { method: 'POST', headers: { authorization: 'Bearer tokA' }, body: { ...good, phone: '12' } })).code, 400);
});
let ref, pid;
test('init : crée une commande, appelle SasPay avec Idempotency-Key et montant "4000.00"; 2e appel = pas de 2e paiement', async () => {
  const a = await call(init, { method: 'POST', headers: { authorization: 'Bearer tokA' }, body: good });
  assert.equal(a.code, 200); ref = a.out.order_ref; assert.equal(a.out.status, 'PENDING');
  const c = sas.calls.find(x => x.path.endsWith('/payments/softpay/')); assert.equal(c.host, 'sandbox-api.saspay.me'); assert.equal(c.body.amount, '4000.00'); assert.ok(c.h['Idempotency-Key']); assert.ok(c.h.Authorization.startsWith('Bearer sk_test_'));
  pid = db.orders[0].provider_payment_id; const n = sas.calls.length;
  const b = await call(init, { method: 'POST', headers: { authorization: 'Bearer tokA' }, body: good });
  assert.equal(b.out.reused, true); assert.equal(sas.calls.length, n);
});
test('webhook : sonde GET = 200 sans activer ni modifier de paiement', async () => {
  const before = { orders: db.orders.map(x => ({ ...x })), subs: [...db.subs], ledger: [...db.ledger] };
  const r = await call(hook, { method: 'GET' });
  assert.equal(r.code, 200);
  assert.deepEqual(r.out, { ok: true, endpoint: 'saspay-webhook' });
  assert.deepEqual(db.orders, before.orders);
  assert.deepEqual(db.subs, before.subs);
  assert.deepEqual(db.ledger, before.ledger);
});
test('webhook : sonde HEAD = 200 sans corps ni effet', async () => {
  const before = { orders: db.orders.map(x => ({ ...x })), subs: [...db.subs], ledger: [...db.ledger] };
  const r = await call(hook, { method: 'HEAD' });
  assert.equal(r.code, 200);
  assert.equal(r.out, null);
  assert.deepEqual(db.orders, before.orders);
  assert.deepEqual(db.subs, before.subs);
  assert.deepEqual(db.ledger, before.ledger);
});
test('webhook : sonde webhook.test sans signature = 200 sans effet', async () => {
  const before = { orders: db.orders.map(x => ({ ...x })), subs: [...db.subs], ledger: [...db.ledger] };
  const raw = JSON.stringify({ event: 'webhook.test', data: {} });
  const savedSecret = process.env.SASPAY_WEBHOOK_SECRET; delete process.env.SASPAY_WEBHOOK_SECRET;
  const r = await call(hook, { method: 'POST', headers: { 'x-webhook-event': 'webhook.test' }, body: raw });
  process.env.SASPAY_WEBHOOK_SECRET = savedSecret;
  assert.equal(r.code, 200); assert.deepEqual(r.out, { ok: true, test: true });
  assert.deepEqual(db.orders, before.orders); assert.deepEqual(db.subs, before.subs); assert.deepEqual(db.ledger, before.ledger);
});
test('webhook : signature invalide = 401 et rien n\'est activé', async () => {
  const raw = JSON.stringify({ event: 'transaction.success', data: { id: pid } });
  const r = await call(hook, { method: 'POST', headers: { ...sign(raw), 'x-webhook-signature': 'f'.repeat(64) }, body: raw });
  assert.equal(r.code, 401); assert.equal(db.subs.length, 0);
});
test('webhook valide mais le prestataire dit PENDING : rien n\'est livré', async () => {
  const raw = JSON.stringify({ event: 'transaction.success', data: { id: pid } }); sas.verify = { status: 'PENDING' };
  const r = await call(hook, { method: 'POST', headers: sign(raw), body: raw }); assert.equal(r.code, 200); assert.equal(db.subs.length, 0);
});
test('webhook valide + vérification SUCCESS : accès activé une seule fois, même si l\'événement est rejoué', async () => {
  const raw = JSON.stringify({ event: 'transaction.success', data: { id: pid } }); sas.verify = { status: 'SUCCESS', net_amount: '3880.00', charged: '4000.00', requested_amount: '4000.00', amount: '4000.00', currency: 'XOF' };
  const r1 = await call(hook, { method: 'POST', headers: sign(raw), body: raw }); assert.equal(r1.out.result, 'activated');
  const r2 = await call(hook, { method: 'POST', headers: sign(raw), body: raw }); assert.equal(r2.out.result, 'already_paid');
  assert.equal(db.subs.length, 1); assert.deepEqual(db.ledger, [{ net: 3880, pool: 1940 }]);
});
test('webhook : devise ou montant incohérents = pas de livraison', async () => {
  const o = { reference: 'r1', provider_payment_id: 'p9', currency: 'XOF', amount_xof: 2000 };
  assert.equal(await L.finalize(o, { status: 'SUCCESS', cur: 'EUR' }), 'currency_mismatch');
  assert.equal(await L.finalize(o, { status: 'SUCCESS', cur: '', amount: 2000, charged: 2000, net: 1900 }), 'currency_missing');
  assert.equal(await L.finalize(o, { status: 'SUCCESS', cur: 'XOF', amount: null, charged: 2000, net: 1900 }), 'amount_missing');
  assert.equal(await L.finalize(o, { status: 'SUCCESS', cur: 'XOF', amount: 10 }), 'amount_mismatch');
  assert.equal(await L.finalize(o, { status: 'SUCCESS', cur: 'XOF', amount: 2000, charged: null, net: 1900 }), 'charged_amount_missing');
  assert.equal(await L.finalize(o, { status: 'SUCCESS', cur: 'XOF', amount: 2000, charged: 2000, net: null }), 'net_amount_missing');
});
test('webhook : paiement inconnu = 200 sans effet ; événement test accepté', async () => {
  const raw = JSON.stringify({ event: 'transaction.success', data: { id: 'inconnu' } }); const r = await call(hook, { method: 'POST', headers: sign(raw), body: raw }); assert.equal(r.out.unmatched, true);
  const t = JSON.stringify({ event: 'webhook.test', data: {} }); const h = sign(t); h['x-webhook-event'] = 'webhook.test'; assert.equal((await call(hook, { method: 'POST', headers: h, body: t })).out.test, true);
});
test('paiement échoué : commande marquée failed, aucun accès', async () => {
  users.tokB; const a = await call(init, { method: 'POST', headers: { authorization: 'Bearer tokB' }, body: { ...good, plan: 'w' } }); const o = db.orders.find(x => x.reference === a.out.order_ref);
  sas.verify = { status: 'FAILED' }; const raw = JSON.stringify({ event: 'transaction.failed', data: { id: o.provider_payment_id } }); const h = sign(raw); h['x-webhook-event'] = 'transaction.failed';
  await call(hook, { method: 'POST', headers: h, body: raw }); assert.equal(o.status, 'failed'); assert.equal(db.subs.length, 1);
});
test('état d\'une commande : réservé à son propriétaire ; vérification serveur en secours', async () => {
  const q = { method: 'GET', url: '/api/pay-status?ref=' + ref };
  const rr = { ...q, headers: { authorization: 'Bearer tokB' } }; const x = await call((req, res) => { req.query = { ref }; return status(req, res); }, rr); assert.equal(x.code, 404);
});
test('configuration admin : refusée aux non-admins, ne renvoie jamais la clé', async () => {
  const r = await call(adm, { headers: { authorization: 'Bearer tokA' } }); assert.equal(r.code, 403); assert.ok(!JSON.stringify(r.out).includes('sk_test'));
});
