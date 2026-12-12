'use strict';
const L = require('./_lib');
let cache = { t: 0, v: null };
module.exports = async (req, res) => {
  if (req.method !== 'GET') return L.send(res, 405, { error: 'method' });
  const u = await L.userFromToken(L.bearer(req)); if (!u) return L.send(res, 401, { error: 'auth' });
  const e = L.env(); if (!e.key) return L.send(res, 503, { error: 'not_configured', message: 'Paiement non configuré.' });
  if (L.keyMode(e.key) !== e.mode) return L.send(res, 503, { error: 'key_mode_mismatch', message: 'La clé SasPay ne correspond pas à l’environnement sélectionné.' });
  if (!cache.v || Date.now() - cache.t > 300000) {
    const [c, r] = await Promise.all([L.saspay('GET', '/countries/'), L.saspay('GET', '/pricing/my-rates/')]);
    if (!r.ok) { L.logDiag('pay_methods_provider_error', r.error && r.error.code); return L.send(res, 502, { error: 'provider', message: 'Moyens de paiement indisponibles pour le moment.' }); }
    if (!c.ok) { L.logDiag('pay_methods_countries_error', c.error && c.error.code); return L.send(res, 502, { error: 'provider', message: 'Moyens de paiement indisponibles pour le moment.' }); }
    cache = { t: Date.now(), v: L.normalizeMethods(c.ok ? c.data : [], r.data) };
  }
  L.send(res, 200, { ...cache.v, checkout: e.checkout });
};
