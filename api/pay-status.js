'use strict';
const L = require('./_lib');
const last = {};
module.exports = async (req, res) => {
  if (req.method !== 'GET') return L.send(res, 405, { error: 'method' });
  const u = await L.userFromToken(L.bearer(req)); if (!u) return L.send(res, 401, { error: 'auth' });
  const ref = String((req.query && req.query.ref) || new URL(req.url, 'http://x').searchParams.get('ref') || ''); if (!/^[0-9a-f-]{36}$/i.test(ref)) return L.send(res, 400, { error: 'ref' });
  let o = await L.getOrder('reference', ref); if (!o || o.user_id !== u.id) return L.send(res, 404, { error: 'not_found' });
  if (o.status === 'pending' && o.provider_payment_id && !o.provider_payment_id.startsWith('cs:') && Date.now() - (last[ref] || 0) > 6000) {
    last[ref] = Date.now();
    try { await L.finalize(o, await L.verifyPayment(o.provider_payment_id)); o = await L.getOrder('reference', ref) || o; } catch (x) {}
  }
  L.send(res, 200, { order_ref: ref, status: o.status, plan: o.plan_id });
};
