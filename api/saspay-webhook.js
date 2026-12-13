'use strict';
const L = require('./_lib');
// Demande à Vercel de ne pas analyser le corps avant ce handler : la
// signature HMAC SasPay se calcule sur le corps brut exact reçu, et
// readRaw lit uniquement le flux Node, sans jamais accéder à la
// propriété body de la requête.
// vercel.json ne contient aucun réglage de body parser (seulement des
// en-têtes et maxDuration) : ce réglage est donc porté ici, au plus près
// de la fonction concernée. Vérification documentaire du 13 décembre
// 2026 : ce réglage est le motif documenté pour les routes API Next.js
// et l'exemple historique @vercel/node de l'article de support Vercel,
// mais sa reconnaissance pour une fonction CommonJS simple dans api/
// n'est pas prouvée par la documentation actuelle, qui recommande
// plutôt la signature Web standard (Request + text()) pour le corps
// brut et précise que l'aide body n'est calculée qu'à l'accès.
// Tant qu'un test signé (webhook.test puis transaction réelle) sur un
// déploiement Preview n'a pas eu lieu, le fonctionnement de la
// signature sur Vercel n'est donc pas déclaré validé.
module.exports = async (req, res) => {
  if (req.method === 'GET') return L.send(res, 200, { ok: true, endpoint: 'saspay-webhook' });
  if (req.method === 'HEAD') { res.statusCode = 200; res.setHeader('Cache-Control', 'no-store'); return res.end(); }
  if (req.method !== 'POST') return L.send(res, 405, { error: 'method' });
  const e = L.env();
  let raw;
  try { raw = await L.readRaw(req); }
  catch (x) { L.logDiag('webhook_raw_stream_unavailable', 'saspay-webhook'); return L.send(res, 500, { error: 'raw_stream_unavailable' }); }
  // Corps vide sur un POST : le flux a peut-être été consommé avant ce
  // handler. On répond 500 pour que SasPay retente la livraison, au lieu
  // d'acquitter silencieusement un événement jamais vérifié.
  if (!raw) { L.logDiag('webhook_empty_body', 'saspay-webhook'); return L.send(res, 500, { error: 'empty_body' }); }
  let ev; try { ev = JSON.parse(raw); } catch (x) { return L.send(res, 200, { ok: true, ignored: 'non-json' }); }
  const h = req.headers || {};
  const type = String(h['x-webhook-event'] || h['x-saspay-event'] || ev.event || ev.type || (ev.data && ev.data.event) || '');
  const signature = h['x-webhook-signature'] || h['x-saspay-signature'] || h['signature'];
  const timestamp = h['x-webhook-timestamp'] || h['x-saspay-timestamp'] || h['x-timestamp'];
  if (type === 'webhook.test') return L.send(res, 200, { ok: true, test: true });
  if (!/^transaction\.(success|failed|cancelled)$/.test(type)) return L.send(res, 200, { ok: true, ignored: type });
  if (!L.webhookIsValid(raw, signature, timestamp, e.whs)) { L.logDiag('webhook_signature_invalid', 'saspay-webhook'); return L.send(res, 401, { error: 'signature' }); }
  const d = (ev.data && typeof ev.data === 'object') ? ev.data : {};
  const meta = (d.metadata && typeof d.metadata === 'object') ? d.metadata : ((ev.metadata && typeof ev.metadata === 'object') ? ev.metadata : {});
  // Seul data.id est utilisé comme identifiant de transaction.
  // data.reference est la référence propre à SasPay, pas un identifiant
  // de transaction : elle n'est jamais utilisée pour vérifier un paiement.
  // Sans data.id, la commande est retrouvée par metadata.order_ref et la
  // vérification se fait avec l'identifiant stocké (session « cs: » en
  // deux temps, ou identifiant SoftPay).
  const pid = d.id || null;
  const mref = meta.order_ref || meta.order_reference || null;
  try {
    let o = pid ? await L.getOrder('provider_payment_id', String(pid)) : null;
    if (!o && mref && /^[0-9a-f-]{36}$/i.test(String(mref))) o = await L.getOrder('reference', String(mref));
    if (!o) { L.logDiag('webhook_unmatched', 'saspay-webhook'); return L.send(res, 200, { ok: true, unmatched: true }); }
    if (o.status === 'paid') return L.send(res, 200, { ok: true, result: 'already_paid' });
    // L'identifiant stocké n'est jamais écrasé ici : pour un paiement hébergé,
    // l'événement peut porter un identifiant de paiement réel différent de
    // l'identifiant de session « cs: » stocké. On vérifie avec l'identifiant
    // de l'événement (ou, à défaut, l'identifiant stocké), et confirm_payment
    // reçoit l'identifiant stocké, seul celui que la base reconnaît.
    // L'ancien code écrasait provider_payment_id sans contrôler le résultat
    // de la mise à jour : en cas d'échec, confirm_payment échouait ensuite
    // sur « payment_mismatch » et la commande restait bloquée.
    const verifyTarget = pid ? String(pid) : o.provider_payment_id;
    const r = await L.finalize(o, await L.verifyPayment(verifyTarget));
    L.send(res, 200, { ok: true, result: r, verification: r });
  } catch (x) { L.logDiag('webhook_processing_error', 'saspay-webhook'); L.send(res, 500, { error: 'processing' }); }
};
module.exports.config = { api: { bodyParser: false } };
