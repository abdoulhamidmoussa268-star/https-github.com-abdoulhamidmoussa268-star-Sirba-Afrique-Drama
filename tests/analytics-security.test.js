'use strict';
/* Tests de sécurité de la migration analytics, exécutés sur un vrai
   PostgreSQL local éphémère (PGlite, en mémoire). Aucune connexion à
   Supabase production, aucune migration exécutée en production.
   Requiert le paquet @electric-sql/pglite (dev uniquement) :
     NODE_PATH=<node_modules> node --test tests/analytics-security.test.js
   Sans le paquet, les tests sont marqués skipped, jamais présentés comme réussis. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let PGlite = null;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { /* skipped ci-dessous */ }

const U = {
  owner: '11111111-1111-1111-1111-111111111111',
  other: '22222222-2222-2222-2222-222222222222',
  admin: '33333333-3333-3333-3333-333333333333',
  creator: '44444444-4444-4444-4444-444444444444',
  premium: '55555555-5555-5555-5555-555555555555'
};
const EP_FREE = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const EP_PREMIUM = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const EP_FREE_S2 = '99999999-9999-9999-9999-999999999999';
const SERIES = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const SESSION = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

async function setup() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
    create table public.profiles (id uuid primary key, role text not null default 'viewer');
    create table public.series (id uuid primary key, creator_id uuid, status text, free_episodes int);
    create table public.episodes (id uuid primary key, series_id uuid, season int, number int, duration_s int);
    create table public.subscriptions (user_id uuid, ends_at timestamptz);
    create table public.watch_events (id bigserial primary key, user_id uuid, episode_id uuid, seconds int check (seconds between 1 and 600), created_at timestamptz default now());
    create function public.is_admin() returns boolean language sql stable security definer
      set search_path = pg_catalog, public, pg_temp as
      $$ select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false) $$;
    create function public.has_pass() returns boolean language sql stable security definer
      set search_path = pg_catalog, public, pg_temp as
      $$ select exists (select 1 from public.subscriptions where user_id = auth.uid() and ends_at > now()) $$;
    create function public.can_watch(ep uuid) returns boolean language sql stable security definer
      set search_path = pg_catalog, public, pg_temp as
      $$ select exists (select 1 from public.episodes e join public.series s on s.id = e.series_id
                         where e.id = ep and s.status = 'published'
                           and (e.number <= s.free_episodes or public.has_pass())) $$;
    insert into public.profiles values
      ('${U.owner}','viewer'), ('${U.other}','viewer'), ('${U.admin}','admin'),
      ('${U.creator}','creator'), ('${U.premium}','viewer');
    insert into public.series values ('${SERIES}', '${U.creator}', 'published', 1);
    insert into public.episodes values
      ('${EP_FREE}', '${SERIES}', 1, 1, 600),
      ('${EP_PREMIUM}', '${SERIES}', 1, 2, 600),
      ('${EP_FREE_S2}', '${SERIES}', 2, 1, 600);
    insert into public.subscriptions values ('${U.premium}', now() + interval '30 days');
    grant usage on schema public, auth to anon, authenticated;
    grant select on public.profiles, public.series, public.episodes to authenticated;
  `);
  const migration = fs.readFileSync(path.join(__dirname, '..', 'database', 'migrations', '20261213_sirba_analytics_watch_sessions.sql'), 'utf8');
  await db.exec(migration);
  return db;
}
const asUser = async (db, uid) => { await db.exec(`select set_config('app.uid', '${uid || ''}', false)`); };
const beat = (db, session, episode, seq, watched, maxpos) =>
  db.query('select public.record_watch_heartbeat($1,$2,$3,$4,$5,$6,$7,$8) as r',
    [session, episode, seq, maxpos, watched, maxpos, 999999, false])
    .then(r => r.rows[0].r);
const sessionRow = async (db, id) =>
  (await db.query('select * from public.watch_sessions where session_id = $1', [id])).rows[0];

test('sécurité analytics : propriété, épisode, fabrication, idempotence, RLS', { skip: !PGlite && '@electric-sql/pglite absent' }, async () => {
  const db = await setup();

  /* Propriétaire : heartbeat normal accepté, borné à 20 s au premier envoi. */
  await asUser(db, U.owner);
  const r1 = await beat(db, SESSION, EP_FREE, 1, 15, 15);
  assert.equal(r1.ok, true); assert.equal(r1.watched_s, 15);

  /* Autre utilisateur, même session : refusé, aucune modification. */
  await asUser(db, U.other);
  await assert.rejects(() => beat(db, SESSION, EP_FREE, 99, 600, 600), /autre utilisateur/);
  let row = await sessionRow(db, SESSION);
  assert.equal(row.watched_s, 15); assert.equal(row.last_seq, 1);

  /* Administrateur et créateur : aucune exception sur la session d'autrui. */
  await asUser(db, U.admin);
  await assert.rejects(() => beat(db, SESSION, EP_FREE, 100, 600, 600), /autre utilisateur/);
  await asUser(db, U.creator);
  await assert.rejects(() => beat(db, SESSION, EP_FREE, 101, 600, 600), /autre utilisateur/);

  /* La clé d'idempotence n'a pas été polluée par les tentatives :
     le propriétaire continue normalement au seq suivant. */
  await asUser(db, U.owner);
  const r2 = await beat(db, SESSION, EP_FREE, 2, 16, 16);
  assert.equal(r2.ok, true); assert.equal(r2.duplicate, false);

  /* Épisode incohérent avec la session : refusé. */
  await assert.rejects(() => beat(db, SESSION, EP_FREE_S2, 3, 20, 20), /incohérent/);

  /* Fabrication de minutes : valeurs arbitraires instantanées bornées
     par le temps réel écoulé, pas de qualification ni de complétion. */
  const fake = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
  const rf = await beat(db, fake, EP_FREE, 1, 3600, 600);
  assert.ok(rf.watched_s <= 20, 'watched borné, reçu ' + rf.watched_s);
  assert.equal(rf.qualified, false);
  assert.equal(rf.completed, false);

  /* Doublon exact et seq périmé : ignorés sans modification. */
  const dup = await beat(db, SESSION, EP_FREE, 2, 500, 500);
  assert.equal(dup.duplicate, true);
  const stale = await beat(db, SESSION, EP_FREE, 1, 500, 500);
  assert.equal(stale.stale, true);
  row = await sessionRow(db, SESSION);
  assert.ok(row.watched_s <= 21);

  /* Non authentifié : refusé. */
  await asUser(db, null);
  await assert.rejects(() => beat(db, SESSION, EP_FREE, 5, 30, 30), /authentification/);

  /* Premium sans abonnement : refusé ; avec abonnement actif : accepté. */
  await asUser(db, U.other);
  await assert.rejects(
    () => beat(db, 'ffffffff-ffff-ffff-ffff-ffffffffffff', EP_PREMIUM, 1, 10, 10),
    /non autorisée/);
  await asUser(db, U.premium);
  const rp = await beat(db, 'ffffffff-ffff-ffff-ffff-ffffffffffff', EP_PREMIUM, 1, 10, 10);
  assert.equal(rp.ok, true);

  /* RLS : un autre utilisateur ne voit pas la session, l'admin la voit,
     le créateur ne voit pas les sessions des spectateurs. */
  const visible = async uid => {
    await asUser(db, uid);
    await db.exec('set role authenticated');
    try {
      const r = await db.query('select count(*)::int as n from public.watch_sessions where session_id = $1', [SESSION]);
      return r.rows[0].n;
    } finally { await db.exec('reset role'); }
  };
  assert.equal(await visible(U.other), 0);
  assert.equal(await visible(U.creator), 0);
  assert.equal(await visible(U.owner), 1);
  assert.equal(await visible(U.admin), 1);

  /* Privilèges : anon ne peut pas exécuter la RPC. */
  await db.exec('set role anon');
  await assert.rejects(() => beat(db, SESSION, EP_FREE, 7, 30, 30), /permission denied/);
  await db.exec('reset role');

  /* Tolérance non cumulable : 20 heartbeats rapprochés avec watched_s
     artificiellement augmenté ne dépassent jamais le temps réel écoulé
     depuis started_at + la tolérance initiale unique de 20 s. */
  await asUser(db, U.owner);
  const rapid = '12121212-1212-1212-1212-121212121212';
  let lastRapid = null;
  for (let seq = 1; seq <= 20; seq++) {
    lastRapid = await beat(db, rapid, EP_FREE, seq, seq * 30, 600);
  }
  assert.ok(lastRapid.watched_s <= 21,
    '20 heartbeats rapprochés bornés à ~20 s, reçu ' + lastRapid.watched_s);
  assert.equal(lastRapid.qualified, false);
  assert.equal(lastRapid.completed, false);

  /* Heartbeats normaux toutes les 15 s : le temps serveur est avancé
     entre chaque envoi (started_at reculé), watched suit normalement,
     y compris après une longue pause/reconnexion sans dépasser la borne. */
  const normal = '34343434-3434-3434-3434-343434343434';
  let rn = await beat(db, normal, EP_FREE, 1, 15, 15);
  assert.equal(rn.watched_s, 15);
  await db.query("update public.watch_sessions set started_at = started_at - interval '15 seconds', last_heartbeat_at = last_heartbeat_at - interval '15 seconds' where session_id = $1", [normal]);
  rn = await beat(db, normal, EP_FREE, 2, 30, 30);
  assert.equal(rn.watched_s, 30); assert.equal(rn.qualified, true);
  await db.query("update public.watch_sessions set started_at = started_at - interval '15 seconds', last_heartbeat_at = last_heartbeat_at - interval '15 seconds' where session_id = $1", [normal]);
  rn = await beat(db, normal, EP_FREE, 3, 45, 45);
  assert.equal(rn.watched_s, 45);
  /* Pause longue puis reconnexion : watched inchangé accepté, et une
     tentative de rattrapage fabriqué reste bornée par le temps écoulé. */
  await db.query("update public.watch_sessions set started_at = started_at - interval '10 minutes', last_heartbeat_at = last_heartbeat_at - interval '10 minutes' where session_id = $1", [normal]);
  rn = await beat(db, normal, EP_FREE, 4, 45, 45);
  assert.equal(rn.watched_s, 45);
  rn = await beat(db, normal, EP_FREE, 5, 3600, 600);
  assert.equal(rn.watched_s, 45, 'pause de 10 minutes : aucun crédit, reçu ' + rn.watched_s);
  assert.equal(rn.completed, false);

  /* Reconnexion après longue interruption : aucun rattrapage fictif,
     le crédit reprend seulement aux heartbeats normaux suivants, et les
     seuils de qualification/complétion ne sont pas contournables. */
  const recon = '56565656-5656-5656-5656-565656565656';
  let rr = await beat(db, recon, EP_FREE, 1, 15, 15);
  assert.equal(rr.watched_s, 15); assert.equal(rr.qualified, false);
  await db.query("update public.watch_sessions set started_at = started_at - interval '1 hour', last_heartbeat_at = last_heartbeat_at - interval '1 hour' where session_id = $1", [recon]);
  rr = await beat(db, recon, EP_FREE, 2, 3600, 600);
  assert.equal(rr.watched_s, 15, 'reconnexion : aucun rattrapage, reçu ' + rr.watched_s);
  assert.equal(rr.qualified, false); assert.equal(rr.completed, false);
  await db.query("update public.watch_sessions set last_heartbeat_at = last_heartbeat_at - interval '15 seconds' where session_id = $1", [recon]);
  rr = await beat(db, recon, EP_FREE, 3, 30, 30);
  assert.equal(rr.watched_s, 30, 'crédit repris après reconnexion, reçu ' + rr.watched_s);
  assert.equal(rr.qualified, true);

  /* Historique watch_events inchangé et compatible. */
  await db.query('insert into public.watch_events (user_id, episode_id, seconds) values ($1,$2,120)', [U.owner, EP_FREE]);
  const legacy = await db.query('select seconds from public.watch_events');
  assert.equal(legacy.rows[0].seconds, 120);

  await db.close();
});
