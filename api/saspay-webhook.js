'use strict';
const L = require('./_lib');
module.exports = async (req, res) => {
  if (req.method === 'GET') return L.send(res, 200, { ok: true, endpoint: 'saspay-webhook' });
  if (req.method === 'HEAD') { res.statusCode = 200; res.setHeader('Cache-Control', 'no-store'); return res.end(); }
  if (req.method !== 'POST') return L.send(res, 405, { error: 'method' });
  const e = L.env(), raw = await L.readRaw(req);
  let ev; try { ev = JSON.parse(raw); } catch (x) { return L.send(res, 200, { ok: true, ignored: 'non-json' }); }
  const type = String(req.headers['x-webhook-event'] || ev.event || '');
  const signature = req.headers['x-webhook-signature'];
  const timestamp = req.headers['x-webhook-timestamp'];
  if (type === 'webhook.test') return L.send(res, 200, { ok: true, test: true });
  if (!/^transaction\.(success|failed|cancelled)$/.test(type)) return L.send(res, 200, { ok: true, ignored: type });
  if (!L.webhookIsValid(raw, signature, timestamp, e.whs)) return L.send(res, 401, { error: 'signature' });
  const d = ev.data || {}, pid = d.id || d.payment_id || null, mref = d.metadata && d.metadata.order_ref;
  try {
    let o = pid ? await L.getOrder('provider_payment_id', String(pid)) : null;
    if (!o && mref && /^[0-9a-f-]{36}$/i.test(String(mref))) {
      const c = await L.getOrder('reference', String(mref));
      if (c && c.status === 'pending' && c.provider_payment_id && c.provider_payment_id.startsWith('cs:') && pid) { await L.sbFetch('/rest/v1/orders?id=eq.' + c.id, { method: 'PATCH', body: JSON.stringify({ provider_payment_id: String(pid) }) }); o = { ...c, provider_payment_id: String(pid) }; }
    }
    if (!o) return L.send(res, 200, { ok: true, unmatched: true });
    const r = await L.finalize(o, await L.verifyPayment(o.provider_payment_id));
    L.send(res, 200, { ok: true, result: r });
  } catch (x) { L.send(res, 500, { error: 'processing' }); }
};
