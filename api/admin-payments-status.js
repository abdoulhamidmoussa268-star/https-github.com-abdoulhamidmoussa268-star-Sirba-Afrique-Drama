'use strict';
const L = require('./_lib');
module.exports = async (req, res) => {
  if (req.method !== 'GET') return L.send(res, 405, { error: 'method' });
  if (!await L.isAdminToken(L.bearer(req))) return L.send(res, 403, { error: 'admin_only' });
  const cfg = L.configStatus();
  const out = {
    apiKeyConfigured: !!L.env().key, keyMode: cfg.keyMode, environment: cfg.environment, environmentMatchesKey: cfg.environmentMatchesKey,
    webhookSecretConfigured: cfg.webhookSecretConfigured, appUrl: L.env().app || null, webhookUrl: cfg.webhookUrl, serviceKeyConfigured: cfg.serviceKeyConfigured, feeMode: cfg.feeMode, checkoutEnabled: cfg.checkoutEnabled,
    // Noms des variables manquantes uniquement, jamais leurs valeurs.
    missing: cfg.missing, appUrlConfigured: cfg.appUrlConfigured, supabaseUrlConfigured: cfg.supabaseUrlConfigured,
    connection: { state: 'non_configure' }
  };
  if (L.env().key) {
    const [c, r] = await Promise.all([L.saspay('GET', '/countries/'), L.saspay('GET', '/pricing/my-rates/')]);
    // La connexion n'est « connectée » que si les deux appels réussissent :
    // un seul appel réussi masquait un pays indisponible côté prestataire.
    // Ce contrôle ne prouve pas la configuration du webhook chez SasPay :
    // l'URL exacte doit être vérifiée manuellement dans le tableau de bord SasPay.
    const failing = !r.ok ? r : (!c.ok ? c : null);
    out.connection = !failing ? { state: 'connecte', rates: L.shape(r.data), countries: L.shape(c.data) } : { state: failing.status === 401 ? 'cle_invalide' : failing.status === 403 ? 'acces_refuse' : failing.status === 429 ? 'limite' : 'erreur', code: failing.error && failing.error.code, countriesOk: c.ok, ratesOk: r.ok };
  }
  L.send(res, 200, out);
};
