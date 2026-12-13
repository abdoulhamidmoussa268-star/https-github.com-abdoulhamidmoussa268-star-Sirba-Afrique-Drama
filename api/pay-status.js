'use strict';
const L = require('./_lib');
const last = {};
// Vérification de secours : elle interroge SasPay et ne livre l'abonnement
// que sur confirmation réelle (finalize). Le retour du site ou une affirmation
// de l'utilisateur n'active jamais rien à lui seul.
// Les paiements hébergés « cs: » sont vérifiés en deux temps, selon la
// documentation officielle SasPay : d'abord le statut de la session
// (GET /checkout-sessions/{session_id}/status/), puis, si la session est
// PAID et la transaction SUCCESS, la transaction elle-même
// (GET /payments/{transaction_id}/verify/) pour les montants et la devise.
// L'identifiant stocké « cs: » reste celui que confirm_payment attend.
// Sans cette vérification, un webhook arrivé trop tôt (vérification encore
// PENDING) ou jamais arrivé laissait la commande bloquée sur
// « En attente de confirmation ». Aucune activation sans SUCCESS.
module.exports = async (req, res) => {
  if (req.method !== 'GET') return L.send(res, 405, { error: 'method' });
  const u = await L.userFromToken(L.bearer(req)); if (!u) return L.send(res, 401, { error: 'auth' });
  const ref = String((req.query && req.query.ref) || new URL(req.url, 'http://x').searchParams.get('ref') || ''); if (!/^[0-9a-f-]{36}$/i.test(ref)) return L.send(res, 400, { error: 'ref' });
  const force = String((req.query && req.query.refresh) || new URL(req.url, 'http://x').searchParams.get('refresh') || '') === '1';
  let o;
  try { o = await L.getOrder('reference', ref); } catch (x) { L.logDiag('order_lookup_error', 'pay-status'); return L.send(res, 502, { error: 'verification_unavailable', verification: 'verify_error' }); }
  if (!o || o.user_id !== u.id) return L.send(res, 404, { error: 'not_found' });
  let verification = o.status === 'paid' ? 'already_paid' : (o.status === 'failed' || o.status === 'cancelled' ? o.status : 'not_checked');
  if (o.status === 'pending' && o.provider_payment_id) {
    const elapsed = Date.now() - (last[ref] || 0);
    if (elapsed > 6000 || (force && elapsed > 2000)) {
      last[ref] = Date.now();
      try {
        verification = await L.finalize(o, await L.verifyPayment(o.provider_payment_id));
        o = await L.getOrder('reference', ref) || o;
      } catch (x) { L.logDiag('verify_error', 'pay-status'); verification = 'verify_error'; }
    } else {
      verification = 'throttled';
    }
  }
  // Aucun identifiant de prestataire : rien à vérifier, la commande reste en
  // attente et doit être relancée depuis la page de paiement.
  if (o.status === 'pending' && !o.provider_payment_id) verification = 'no_provider_payment_id';
  L.send(res, 200, { order_ref: ref, status: o.status, plan: o.plan_id, verification, provider_payment_id_present: !!o.provider_payment_id, checked_at: new Date().toISOString() });
};
