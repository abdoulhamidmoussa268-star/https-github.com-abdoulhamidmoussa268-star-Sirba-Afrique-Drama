'use strict';
const L = require('./_lib');
module.exports = async (req, res) => {
  if (req.method !== 'GET') return L.send(res, 405, { error: 'method' });
  if (!await L.isAdminToken(L.bearer(req))) return L.send(res, 403, { error: 'admin_only' });
  const e = L.env(), out = {
    apiKeyConfigured: !!e.key, keyMode: !e.key ? null : L.keyMode(e.key), environment: e.mode, environmentMatchesKey: !!e.key && L.keyMode(e.key) === e.mode,
    webhookSecretConfigured: !!e.whs, appUrl: e.app || null, webhookUrl: (e.app || '') + '/api/saspay-webhook', serviceKeyConfigured: !!e.srv, feeMode: e.fee, checkoutEnabled: e.checkout,
    connection: { state: 'non_configure' }
  };
  if (e.key) {
    const [c, r] = await Promise.all([L.saspay('GET', '/countries/'), L.saspay('GET', '/pricing/my-rates/')]);
    out.connection = r.ok ? { state: 'connecte', rates: L.shape(r.data), countries: c.ok ? L.shape(c.data) : null } : { state: r.status === 401 ? 'cle_invalide' : r.status === 403 ? 'acces_refuse' : r.status === 429 ? 'limite' : 'erreur', code: r.error && r.error.code };
  }
  L.send(res, 200, out);
};
