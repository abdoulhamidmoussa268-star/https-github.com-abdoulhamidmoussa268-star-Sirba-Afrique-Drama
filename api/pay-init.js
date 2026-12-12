'use strict';
const L = require('./_lib');
module.exports = async (req, res) => {
  if (req.method !== 'POST') return L.send(res, 405, { error: 'method' });
  const u = await L.userFromToken(L.bearer(req)); if (!u) return L.send(res, 401, { error: 'auth' });
  const b = await L.readJson(req); if (!b) return L.send(res, 400, { error: 'json' });
  const e = L.env(), cfg = L.configStatus(); if (!cfg.configured) return L.send(res, 503, { error: 'not_configured', message: 'Paiement non configuré : clé SasPay, secret webhook, adresse du site et clé serveur Supabase requis.', missing: cfg.missing });
  if (L.keyMode(e.key) !== e.mode) return L.send(res, 503, { error: 'key_mode_mismatch', message: 'La clé SasPay ne correspond pas à l’environnement sélectionné. Aucun paiement n’a été lancé.' });
  const mode = b.mode === 'checkout' ? 'checkout' : 'softpay';
  if (b.terms !== true) return L.send(res, 400, { error: 'terms', message: 'Accepte les conditions pour continuer.' });
  if (!/^[a-z0-9]{1,10}$/.test(String(b.plan || ''))) return L.send(res, 400, { error: 'plan' });
  if (mode === 'softpay') {
    if (!/^[A-Z]{2}$/.test(String(b.country || ''))) return L.send(res, 400, { error: 'country' });
    if (!/^[a-z0-9_]{2,40}$/i.test(String(b.network || ''))) return L.send(res, 400, { error: 'network' });
    if (!/^\+?[0-9]{8,15}$/.test(String(b.phone || '').replace(/[\s.-]/g, ''))) return L.send(res, 400, { error: 'phone', message: 'Numéro invalide.' });
  } else if (!e.checkout) return L.send(res, 400, { error: 'checkout_disabled', message: 'Cette méthode n’est pas activée.' });
  let order;
  try { order = await L.rpc('create_order', { uid: u.id, plan: b.plan, ctry: mode === 'softpay' ? b.country : null, net: mode === 'softpay' ? b.network : 'checkout' }); }
  catch (x) { return L.send(res, 400, { error: 'order', message: 'Formule introuvable.' }); }
  if (order.provider_payment_id) return L.send(res, 200, { order_ref: order.reference, status: 'PENDING', checkout_url: order.checkout_url || null, reused: true }); // anti double paiement
  const name = (u.meta.full_name || u.meta.name || (u.email || 'client').split('@')[0]).toString();
  const parts = name.trim().split(/\s+/), first = (parts[0] || 'Client').slice(0, 40), last = (parts.slice(1).join(' ') || 'SIRBA').slice(0, 40);
  const desc = 'SIRBA - abonnement ' + (order.plan_id === 'w' ? 'hebdomadaire' : 'mensuel');
  let r, pid;
  if (mode === 'softpay') {
    const phone = '+' + String(b.phone).replace(/[^\d]/g, '');
    const body = { amount: L.fmtAmount(Number(order.amount_xof)), currency: order.currency, country: b.country, network: b.network, description: desc, fee_charge_mode: e.fee, customer: { email: u.email, first_name: first, last_name: last, phone }, metadata: { order_ref: order.reference } };
    if (b.otp) body.otp = String(b.otp).replace(/\D/g, '').slice(0, 12);
    r = await L.saspay('POST', '/payments/softpay/', body, L.idemKey(order.reference, b.network, phone, b.otp || ''));
    pid = r.ok && r.data && r.data.id;
  } else {
    r = await L.saspay('POST', '/checkout-sessions/', { amount: L.fmtAmount(Number(order.amount_xof)), currency: order.currency, description: desc, customer_email: u.email, customer_name: name.slice(0, 80), return_url: e.app + '/#/pay/' + order.reference, fee_charge_mode: e.fee, metadata: { order_ref: order.reference } }, L.idemKey(order.reference, 'checkout'));
    pid = r.ok && r.data && r.data.id ? 'cs:' + r.data.id : null;
  }
  if (!r.ok || !pid) { const code = r.error && r.error.code; L.logDiag('pay_init_provider_error', code || 'provider'); return L.send(res, r.status === 429 ? 429 : 422, { error: code || 'provider', message: code === 'prepayment_otp_missing' ? 'Un code OTP est requis pour ce réseau.' : 'Le paiement n’a pas pu être lancé. Vérifie le numéro et le réseau.' }); }
  const url = (r.data && r.data.checkout_url) || '';
  if (mode === 'checkout' && !url) {
    // Sans URL de paiement hébergé, l'utilisateur ne peut pas payer : on ne
    // rattache pas la session, la commande reste réutilisable pour un nouvel essai.
    L.logDiag('checkout_url_missing', 'pay-init');
    return L.send(res, 422, { error: 'checkout_unavailable', message: 'Le paiement hébergé n’a pas renvoyé de lien de paiement. Réessaie dans quelques instants.' });
  }
  try { await L.rpc('attach_payment', { ref: order.reference, pid: String(pid), url }); } catch (x) { L.logDiag('attach_error', 'pay-init'); return L.send(res, 500, { error: 'attach' }); }
  L.send(res, 200, { order_ref: order.reference, status: 'PENDING', checkout_url: url || null });
};
