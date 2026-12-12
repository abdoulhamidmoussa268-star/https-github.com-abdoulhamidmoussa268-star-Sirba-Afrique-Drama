'use strict';
const L = require('./_lib');
module.exports = async (req, res) => {
  if (req.method === 'GET') return L.send(res, 200, { ok: true, endpoint: 'saspay-webhook' });
  if (req.method === 'HEAD') { res.statusCode = 200; res.setHeader('Cache-Control', 'no-store'); return res.end(); }
  if (req.method !== 'POST') return L.send(res, 405, { error: 'method' });
  const e = L.env(), raw = await L.readRaw(req);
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
  const pid = d.id || d.payment_id || d.transaction_id || d.reference || ev.payment_id || null;
  const mref = meta.order_ref || meta.order_reference || meta.reference || null;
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
