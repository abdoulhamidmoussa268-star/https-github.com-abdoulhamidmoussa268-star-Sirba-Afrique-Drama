'use strict';
/* Tests du noyau analytics SIRBA — données simulées, aucun accès réseau. */
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../js/analytics-core.js');

test('dates Africa/Niamey : le jour bascule à 23:00 UTC', () => {
  assert.equal(A.dayKey('2026-12-13T22:59:00Z'), '2026-12-13');
  assert.equal(A.dayKey('2026-12-13T23:00:00Z'), '2026-12-14');
  assert.equal(A.dayKey('2026-12-13T00:30:00Z'), '2026-12-13');
  assert.equal(A.dayLabel('2026-12-07'), '7 déc.');
});

test('graphique 7 jours : jours sans activité conservés à zéro, dates présentes', () => {
  const events = [
    { at: '2026-12-11T10:00:00Z', seconds: 600, userId: 'u1', episodeId: 'e1', sessionId: 's1', qualified: true },
    { at: '2026-12-13T10:00:00Z', seconds: 120, userId: 'u2', episodeId: 'e1', sessionId: 's2', qualified: false }
  ];
  const rows = A.aggregateDaily(events, '2026-12-07', '2026-12-13');
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.map(r => A.dayLabel(r.key)), ['7 déc.', '8 déc.', '9 déc.', '10 déc.', '11 déc.', '12 déc.', '13 déc.']);
  assert.equal(rows[0].views, 0); assert.equal(rows[0].seconds, 0); assert.equal(rows[0].uniques, 0);
  assert.equal(rows[4].views, 1); assert.equal(rows[4].minutes, 10); assert.equal(rows[4].uniques, 1);
  assert.equal(rows[6].qualifiedViews, 0);
});

test('30 / 90 jours et 12 mois : longueurs et zéro-fill', () => {
  assert.equal(A.lastNDays(30, Date.parse('2026-12-13T12:00:00Z')).length, 30);
  assert.equal(A.lastNDays(90, Date.parse('2026-12-13T12:00:00Z')).length, 90);
  const months = A.lastNMonths(12, Date.parse('2026-12-13T12:00:00Z'));
  assert.equal(months.length, 12); assert.equal(months[11], '2026-12'); assert.equal(months[0], '2026-01');
  const rows = A.aggregateMonthly([], months);
  assert.equal(rows.length, 12); assert.ok(rows.every(r => r.views === 0 && r.seconds === 0));
});

test('totaux : lectures commencées, qualifiées, uniques, minutes et heures', () => {
  const events = [
    { at: '2026-12-13T10:00:00Z', seconds: 1800, userId: 'u1', episodeId: 'e1', sessionId: 's1', qualified: true },
    { at: '2026-12-13T10:05:00Z', seconds: 1800, userId: 'u1', episodeId: 'e1', sessionId: 's1', qualified: true },
    { at: '2026-12-13T11:00:00Z', seconds: 60, userId: 'u2', episodeId: 'e2', sessionId: 's2', qualified: false }
  ];
  const t = A.totals(events);
  assert.equal(t.started, 2); assert.equal(t.qualified, 1); assert.equal(t.uniques, 2);
  assert.equal(t.minutes, 61); assert.ok(Math.abs(t.hours - 3660 / 3600) < 1e-9);
});

test('classement TOP contenus : barres proportionnelles au premier, tris', () => {
  const rows = [
    { id: 'a', title: 'A', views: 10, uniques: 8, seconds: 3600, completion: 0.5 },
    { id: 'b', title: 'B', views: 40, uniques: 30, seconds: 7200, completion: 0.9 },
    { id: 'c', title: 'C', views: 20, uniques: 5, seconds: 1800, completion: null }
  ];
  const byViews = A.rankContents(rows, 'views', 10);
  assert.deepEqual(byViews.map(r => r.id), ['b', 'c', 'a']);
  assert.equal(byViews[0].bar, 1); assert.equal(byViews[1].bar, 0.5);
  assert.equal(byViews[0].hours, 2); assert.equal(byViews[0].rank, 1);
  assert.deepEqual(A.rankContents(rows, 'uniques').map(r => r.id), ['b', 'a', 'c']);
  assert.deepEqual(A.rankContents(rows, 'completion').map(r => r.id), ['b', 'a', 'c']);
});

test('heartbeat : pauses, retours et avances ne comptent pas deux fois', () => {
  const tr = A.createWatchTracker({ episodeId: 'e1', duration: 600, sessionId: 'sess-test' });
  tr.sample(0, true);
  for (let p = 1; p <= 40; p++) tr.sample(p, true);      // 0→40 regardé
  tr.sample(40, false);                                    // pause
  tr.sample(10, true);                                     // retour en arrière (seek)
  for (let p = 11; p <= 30; p++) tr.sample(p, true);       // déjà vu : ne recompte pas
  tr.seek(500); tr.sample(500, true);                      // avance rapide
  for (let p = 501; p <= 510; p++) tr.sample(p, true);     // 500→510 regardé
  assert.equal(Math.round(tr.watchedSeconds()), 50);
  assert.equal(tr.qualified(), true);
  assert.equal(tr.completed(), false);
  const h1 = tr.heartbeat(false), h2 = tr.heartbeat(true);
  assert.equal(h1.idempotency_key, 'sess-test:1');
  assert.equal(h2.idempotency_key, 'sess-test:2');
  assert.equal(h2.watched_s, 50);
  assert.equal(h2.final, true);
});

test('visionnage qualifié : seuil 30 s ou 50 % de la durée', () => {
  const short = A.createWatchTracker({ episodeId: 'e', duration: 40, sessionId: 'q1' });
  short.sample(0, true); for (let p = 1; p <= 20; p++) short.sample(p, true);
  assert.equal(short.qualified(), true);
  const brief = A.createWatchTracker({ episodeId: 'e', duration: 600, sessionId: 'q2' });
  brief.sample(0, true); for (let p = 1; p <= 5; p++) brief.sample(p, true);
  assert.equal(brief.qualified(), false);
});

test('saisons : S1E1 et S2E1 distincts, voisins, numérotation par saison', () => {
  const eps = [
    { id: 's1e1', season: 1, n: 1 }, { id: 's1e2', season: 1, n: 2 },
    { id: 's2e1', season: 2, n: 1 }, { id: 's2e2', season: 2, n: 2 }
  ];
  assert.equal(A.findEpisode(eps, 1, 1).id, 's1e1');
  assert.equal(A.findEpisode(eps, 2, 1).id, 's2e1');
  assert.notEqual(A.episodeKey('serie', 1, 1), A.episodeKey('serie', 2, 1));
  const nb = A.neighbours(eps, 2, 1);
  assert.equal(nb.prev.id, 's1e2'); assert.equal(nb.next.id, 's2e2');
  assert.equal(A.nextEpisodeNumber(eps, 2), 3);
  assert.equal(A.nextEpisodeNumber(eps, 3), 1);
  assert.deepEqual(A.parseWatchRoute(['abc', '1']), { seriesId: 'abc', season: 1, number: 1 });
  assert.deepEqual(A.parseWatchRoute(['abc', '2', '1']), { seriesId: 'abc', season: 2, number: 1 });
  assert.equal(A.watchRoute('abc', 2, 1), '#/w/abc/2/1');
});

test('stockage : Supabase actif, limite 50 Mo, R2 refusé tant que non configuré', async () => {
  const calls = [];
  const client = { storage: { from: b => ({
    upload: async (p, f) => { calls.push(['upload', b, p]); return { data: { path: p } }; },
    createSignedUrl: async (p, e) => ({ data: { signedUrl: 'https://signed/' + b + '/' + p + '?e=' + e } }),
    getPublicUrl: p => ({ data: { publicUrl: 'https://public/' + b + '/' + p } }),
    remove: async paths => { calls.push(['remove', b, paths]); return { data: [] }; }
  }) } };
  const st = A.createStorageAdapter({ provider: 'supabase', client });
  assert.equal(st.configured, true);
  assert.equal(await st.playbackUrl('ep1'), 'https://signed/videos/ep1/video.mp4?e=3600');
  await assert.rejects(() => st.upload('videos', 'ep1/video.mp4', { size: 51 * 1024 * 1024 }), /50 Mo/);
  const r2 = A.createStorageAdapter({ provider: 'r2' });
  assert.equal(r2.configured, false);
  assert.throws(() => r2.upload('videos', 'x', {}), /R2 non configuré/);
});
