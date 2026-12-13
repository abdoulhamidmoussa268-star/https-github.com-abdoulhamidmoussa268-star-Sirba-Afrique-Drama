'use strict';
/* SIRBA — noyau analytics pur (aucun accès réseau, aucun DOM).
   Utilisé par le dashboard administrateur, le suivi de lecture et les tests.
   Fuseau de référence : Africa/Niamey. Les journées sans activité sont
   conservées avec une valeur zéro, jamais supprimées. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SirbaAnalytics = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const TZ = 'Africa/Niamey';
  const DAY_MS = 86400000;

  /* ---------- Dates (Africa/Niamey) ---------- */
  const dayKey = (ts, tz) => {
    const d = new Date(ts);
    if (isNaN(d)) return null;
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz || TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    const g = t => (parts.find(p => p.type === t) || {}).value;
    return g('year') + '-' + g('month') + '-' + g('day');
  };
  const keyToUTC = key => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const addDays = (key, n) => new Date(keyToUTC(key) + n * DAY_MS).toISOString().slice(0, 10);
  const dayRange = (fromKey, toKey) => {
    const out = [];
    if (!fromKey || !toKey || fromKey > toKey) return out;
    for (let k = fromKey; k <= toKey; k = addDays(k, 1)) out.push(k);
    return out;
  };
  const lastNDays = (n, nowTs) => { const end = dayKey(nowTs || Date.now()); return dayRange(addDays(end, -(n - 1)), end); };
  const monthKey = key => key.slice(0, 7);
  const lastNMonths = (n, nowTs) => {
    const end = dayKey(nowTs || Date.now());
    let [y, m] = end.split('-').map(Number);
    const out = [];
    for (let i = 0; i < n; i++) { out.unshift(y + '-' + String(m).padStart(2, '0')); m--; if (m === 0) { m = 12; y--; } }
    return out;
  };
  const FR_MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const dayLabel = key => { const [, m, d] = key.split('-').map(Number); return d + ' ' + FR_MONTHS[m - 1]; };
  const monthLabel = key => { const [y, m] = key.split('-').map(Number); return FR_MONTHS[m - 1] + ' ' + y; };

  /* ---------- Agrégation quotidienne / mensuelle ----------
     events : [{ at, seconds, userId, episodeId, sessionId, qualified }]
     - views : sessions distinctes (sessionId) ; sans sessionId, regroupement
       utilisateur+épisode+jour (ancien watch_events, étiqueté comme tel).
     - qualifiedViews : sessions ayant atteint le seuil qualifié.
     - uniques : spectateurs distincts (userId non nul). */
  const emptyBucket = key => ({ key, views: 0, qualifiedViews: 0, seconds: 0, minutes: 0, hours: 0, uniques: 0, _sessions: new Set(), _qualified: new Set(), _users: new Set() });
  const aggregate = (events, keys, keyOf) => {
    const buckets = new Map(keys.map(k => [k, emptyBucket(k)]));
    for (const ev of events || []) {
      const dk = dayKey(ev.at);
      if (!dk) continue;
      const b = buckets.get(keyOf(dk));
      if (!b) continue;
      const sess = ev.sessionId || ('legacy:' + (ev.userId || 'anon') + ':' + ev.episodeId + ':' + dk);
      b._sessions.add(sess);
      if (ev.qualified) b._qualified.add(sess);
      if (ev.userId) b._users.add(ev.userId);
      b.seconds += Math.max(0, Number(ev.seconds) || 0);
    }
    return keys.map(k => {
      const b = buckets.get(k);
      return { key: k, views: b._sessions.size, qualifiedViews: b._qualified.size, seconds: b.seconds, minutes: b.seconds / 60, hours: b.seconds / 3600, uniques: b._users.size };
    });
  };
  const aggregateDaily = (events, fromKey, toKey) => aggregate(events, dayRange(fromKey, toKey), dk => dk);
  const aggregateMonthly = (events, months) => aggregate(events, months, dk => monthKey(dk));

  /* ---------- Totaux et classement ---------- */
  const totals = events => {
    const sessions = new Set(), qualified = new Set(), users = new Set();
    let seconds = 0;
    for (const ev of events || []) {
      const dk = dayKey(ev.at) || '';
      const sess = ev.sessionId || ('legacy:' + (ev.userId || 'anon') + ':' + ev.episodeId + ':' + dk);
      sessions.add(sess);
      if (ev.qualified) qualified.add(sess);
      if (ev.userId) users.add(ev.userId);
      seconds += Math.max(0, Number(ev.seconds) || 0);
    }
    return { started: sessions.size, qualified: qualified.size, uniques: users.size, seconds, minutes: seconds / 60, hours: seconds / 3600 };
  };
  const completionRate = (watchedUniqueSeconds, durationSeconds) => {
    const d = Number(durationSeconds) || 0;
    if (d <= 0) return null;
    return Math.min(1, Math.max(0, (Number(watchedUniqueSeconds) || 0) / d));
  };
  /* rows : [{ id, title, subtitle, poster, views, uniques, seconds, completion }]
     metric : views | seconds | hours | uniques | completion */
  const rankContents = (rows, metric, limit) => {
    const val = r => metric === 'hours' ? (r.seconds || 0) / 3600 : metric === 'completion' ? (r.completion == null ? -1 : r.completion) : (r[metric] || 0);
    const sorted = [...(rows || [])].sort((a, b) => val(b) - val(a) || (b.views || 0) - (a.views || 0));
    const max = sorted.length ? val(sorted[0]) : 0;
    const out = sorted.map((r, i) => ({ ...r, rank: i + 1, minutes: (r.seconds || 0) / 60, hours: (r.seconds || 0) / 3600, bar: max > 0 ? Math.max(0, val(r)) / max : 0 }));
    return limit ? out.slice(0, limit) : out;
  };

  /* ---------- Suivi de lecture (heartbeat, idempotent) ----------
     Le temps regardé est l'union des intervalles réellement lus :
     pauses, retours en arrière et avances rapides ne comptent pas deux fois.
     Chaque heartbeat porte une clé d'idempotence session+seq ; un même
     seq renvoyé (reconnexion, double envoi) est ignoré côté serveur. */
  const QUALIFIED_SECONDS = 30;
  const mergeIntervals = intervals => {
    const sorted = intervals.filter(i => i[1] > i[0]).sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const iv of sorted) {
      const last = out[out.length - 1];
      if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
      else out.push([iv[0], iv[1]]);
    }
    return out;
  };
  const unionSeconds = intervals => mergeIntervals(intervals).reduce((a, i) => a + (i[1] - i[0]), 0);
  const createWatchTracker = opts => {
    const o = opts || {};
    const sessionId = o.sessionId || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 's' + Date.now() + Math.random().toString(36).slice(2));
    let intervals = [], lastPos = null, maxPos = 0, seq = 0, started = false;
    const duration = () => Number(o.duration) || 0;
    const watched = () => unionSeconds(intervals);
    const isQualified = () => watched() >= QUALIFIED_SECONDS || (duration() > 0 && watched() >= duration() * 0.5);
    return {
      sessionId,
      /* À appeler sur timeupdate / play / pause / seeked. dt réel borné :
         un saut > 2 s entre deux positions est un seek, pas du visionnage. */
      sample(pos, playing) {
        pos = Math.max(0, Number(pos) || 0);
        if (playing && lastPos !== null) {
          const dt = pos - lastPos;
          if (dt > 0 && dt <= 2) intervals.push([lastPos, pos]);
        }
        if (playing) started = true;
        lastPos = pos;
        if (pos > maxPos) maxPos = pos;
        if (intervals.length > 400) intervals = mergeIntervals(intervals);
      },
      seek(pos) { lastPos = Math.max(0, Number(pos) || 0); },
      watchedSeconds: watched,
      maxPosition: () => maxPos,
      qualified: isQualified,
      completed: () => duration() > 0 && maxPos >= duration() * 0.95,
      completion: () => completionRate(watched(), duration()),
      started: () => started,
      heartbeat(final) {
        seq += 1;
        return {
          session_id: sessionId,
          episode_id: o.episodeId || null,
          seq,
          idempotency_key: sessionId + ':' + seq,
          position_s: Math.round(lastPos || 0),
          watched_s: Math.round(watched()),
          max_position_s: Math.round(maxPos),
          duration_s: Math.round(duration()) || null,
          qualified: isQualified(),
          completed: duration() > 0 && maxPos >= duration() * 0.95,
          final: !!final
        };
      }
    };
  };

  /* ---------- Saisons / épisodes ---------- */
  const episodeKey = (seriesId, season, number) => seriesId + ':S' + Math.max(1, +season || 1) + 'E' + (+number || 0);
  const sortEpisodes = eps => [...(eps || [])].sort((a, b) => (Math.max(1, +a.season || 1) - Math.max(1, +b.season || 1)) || ((+a.n || +a.number || 0) - (+b.n || +b.number || 0)));
  const findEpisode = (eps, season, number) => (eps || []).find(e => Math.max(1, +e.season || 1) === Math.max(1, +season || 1) && (+e.n || +e.number) === +number) || null;
  const neighbours = (eps, season, number) => {
    const sorted = sortEpisodes(eps);
    const i = sorted.findIndex(e => Math.max(1, +e.season || 1) === Math.max(1, +season || 1) && (+e.n || +e.number) === +number);
    return { prev: i > 0 ? sorted[i - 1] : null, next: i >= 0 && i < sorted.length - 1 ? sorted[i + 1] : null, index: i, total: sorted.length };
  };
  const nextEpisodeNumber = (eps, season) => {
    const inSeason = (eps || []).filter(e => Math.max(1, +e.season || 1) === Math.max(1, +season || 1));
    return inSeason.length ? Math.max(...inSeason.map(e => +e.n || +e.number || 0)) + 1 : 1;
  };
  const watchRoute = (seriesId, season, number) => '#/w/' + seriesId + '/' + Math.max(1, +season || 1) + '/' + (+number || 1);
  /* Ancienne route #/w/:id/:n = saison 1. Nouvelle #/w/:id/:saison/:n. */
  const parseWatchRoute = parts => {
    const p = (parts || []).filter(x => x !== '' && x != null);
    if (p.length >= 3) return { seriesId: p[0], season: Math.max(1, +p[1] || 1), number: Math.max(1, +p[2] || 1) };
    if (p.length === 2) return { seriesId: p[0], season: 1, number: Math.max(1, +p[1] || 1) };
    return null;
  };

  /* ---------- Stockage : interface unique, Supabase actif, R2 futur ----------
     Aucun fichier n'est déplacé. R2 n'est pas activé : sans configuration
     explicite, l'adaptateur R2 refuse toute opération. */
  const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
  const createStorageAdapter = cfg => {
    const c = cfg || {};
    if (c.provider === 'r2') {
      const refuse = () => { throw new Error('Cloudflare R2 non configuré : stockage Supabase toujours actif.'); };
      return { provider: 'r2', configured: false, upload: refuse, playbackUrl: refuse, signedUrl: refuse, remove: refuse };
    }
    const client = c.client;
    if (!client || !client.storage) throw new Error('Client Supabase Storage manquant.');
    return {
      provider: 'supabase',
      configured: true,
      maxVideoBytes: MAX_VIDEO_BYTES,
      async upload(bucket, path, file, opts) {
        if (bucket === 'videos' && file && file.size > MAX_VIDEO_BYTES) throw new Error('Vidéo trop lourde (50 Mo maximum).');
        const r = await client.storage.from(bucket).upload(path, file, opts || {});
        if (r.error) throw r.error;
        return r.data;
      },
      publicUrl(bucket, path) { const r = client.storage.from(bucket).getPublicUrl(path); return r && r.data ? r.data.publicUrl : null; },
      async signedUrl(bucket, path, expiresIn) {
        const r = await client.storage.from(bucket).createSignedUrl(path, expiresIn || 3600);
        if (r.error) throw r.error;
        return r.data.signedUrl;
      },
      /* Lecture vidéo : URL signée temporaire, jamais publique. */
      async playbackUrl(episodeId, expiresIn) { return this.signedUrl('videos', episodeId + '/video.mp4', expiresIn || 3600); },
      async remove(bucket, paths) {
        const r = await client.storage.from(bucket).remove(Array.isArray(paths) ? paths : [paths]);
        if (r.error) throw r.error;
        return r.data;
      }
    };
  };

  return {
    TZ, QUALIFIED_SECONDS, MAX_VIDEO_BYTES,
    dayKey, addDays, dayRange, lastNDays, lastNMonths, monthKey, dayLabel, monthLabel,
    aggregateDaily, aggregateMonthly, totals, completionRate, rankContents,
    mergeIntervals, unionSeconds, createWatchTracker,
    episodeKey, sortEpisodes, findEpisode, neighbours, nextEpisodeNumber, watchRoute, parseWatchRoute,
    createStorageAdapter
  };
});
