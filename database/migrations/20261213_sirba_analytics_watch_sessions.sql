-- SIRBA — Analytics vidéo : sessions de lecture et heartbeats idempotents.
-- MIGRATION PRÉPARÉE, NON EXÉCUTÉE. Ne pas appliquer en production sans
-- l'autorisation explicite du propriétaire. Aucune donnée existante n'est
-- modifiée ni supprimée : seules de nouvelles tables/fonctions sont créées.
-- L'historique watch_events reste inchangé et compatible.
--
-- Sécurité (audit du 13 décembre 2026, correction du commit c5a10e4c) :
-- 1. Une session appartient à auth.uid() : tout heartbeat sur la session
--    d'un autre utilisateur est refusé avant toute modification, y compris
--    pour un administrateur ou un créateur (aucune exception).
-- 2. L'episode_id doit correspondre à celui de la session existante.
-- 3. Les minutes ne sont pas fabriquables depuis le navigateur : seul le
--    temps de lecture observé intervalle par intervalle est crédité
--    (premier heartbeat 20 s max, ensuite temps réel depuis le heartbeat
--    précédent plafonné à 20 s, trou de plus de 45 s = aucun crédit, donc
--    une pause ou une reconnexion ne devient jamais du temps regardé),
--    borné aussi par la durée connue de l'épisode, et monotone.
--    La durée envoyée par le client n'est jamais utilisée comme borne.
-- 4. Idempotence et concurrence : verrou de ligne (FOR UPDATE) sur la
--    session, clé d'idempotence unique session:seq vérifiée APRÈS le
--    contrôle de propriété (un tiers ne peut pas polluer les clés d'une
--    session), seq périmé (<= dernier seq) ignoré sans modification.
-- 5. Qualification et complétion recalculées côté serveur ; la complétion
--    exige d'avoir réellement regardé au moins 50 % de l'épisode, un saut
--    à la fin ne suffit pas.
-- 6. RLS : lecture des sessions pour l'administrateur (dashboard) ou le
--    propriétaire ; un créateur ne voit pas les sessions des spectateurs.
--    Aucune écriture directe depuis le navigateur : RPC SECURITY DEFINER
--    seule, search_path figé, exécution réservée aux authentifiés.

create table if not exists public.watch_sessions (
  session_id uuid primary key,
  user_id uuid references public.profiles(id) on delete set null,
  episode_id uuid not null references public.episodes(id) on delete cascade,
  started_at timestamptz not null default now(),
  last_heartbeat_at timestamptz not null default now(),
  last_seq integer not null default 0 check (last_seq >= 0),
  position_s integer not null default 0 check (position_s >= 0),
  watched_s integer not null default 0 check (watched_s >= 0),
  max_position_s integer not null default 0 check (max_position_s >= 0),
  duration_s integer check (duration_s is null or duration_s > 0),
  qualified boolean not null default false,
  completed boolean not null default false,
  finished boolean not null default false
);
create index if not exists watch_sessions_episode_started_idx
  on public.watch_sessions (episode_id, started_at desc);
create index if not exists watch_sessions_user_started_idx
  on public.watch_sessions (user_id, started_at desc);
create index if not exists watch_sessions_started_idx
  on public.watch_sessions (started_at desc);

create table if not exists public.watch_heartbeats (
  idempotency_key text primary key,
  session_id uuid not null references public.watch_sessions(session_id) on delete cascade,
  seq integer not null check (seq > 0),
  received_at timestamptz not null default now()
);

alter table public.watch_sessions enable row level security;
alter table public.watch_heartbeats enable row level security;

drop policy if exists ws_sel on public.watch_sessions;
create policy ws_sel on public.watch_sessions
  for select to authenticated
  using (public.is_admin() or user_id = auth.uid());
drop policy if exists wh_sel on public.watch_heartbeats;
create policy wh_sel on public.watch_heartbeats
  for select to authenticated
  using (public.is_admin());

revoke all on public.watch_sessions from public, anon, authenticated;
revoke all on public.watch_heartbeats from public, anon, authenticated;
grant select on public.watch_sessions to authenticated;
grant select on public.watch_heartbeats to authenticated;

create or replace function public.record_watch_heartbeat(
  p_session_id uuid,
  p_episode_id uuid,
  p_seq integer,
  p_position_s integer,
  p_watched_s integer,
  p_max_position_s integer,
  p_duration_s integer default null,
  p_final boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  ep record;
  sess record;
  cap integer;
  allowed integer;
  gap_s integer;
  credit_s integer;
  watched integer;
  maxpos integer;
  is_qualified boolean;
  is_completed boolean;
  inserted boolean;
begin
  if auth.uid() is null then
    raise exception 'authentification requise';
  end if;
  if p_session_id is null or p_episode_id is null or coalesce(p_seq, 0) <= 0 then
    raise exception 'heartbeat invalide';
  end if;

  select e.id, e.number, e.season, e.duration_s, s.free_episodes, s.status, s.creator_id
    into ep
    from public.episodes e
    join public.series s on s.id = e.series_id
   where e.id = p_episode_id;
  if not found then
    raise exception 'épisode introuvable';
  end if;

  -- Autorisation de lecture : même règle que le lecteur (gratuit/Premium),
  -- plus l'aperçu du créateur propriétaire et de l'administrateur.
  if not (public.can_watch(p_episode_id)
          or ep.creator_id = auth.uid()
          or public.is_admin()) then
    raise exception 'lecture non autorisée';
  end if;

  -- Création de la session au premier heartbeat, propriétaire = auth.uid().
  insert into public.watch_sessions (session_id, user_id, episode_id, duration_s)
  values (p_session_id, auth.uid(), p_episode_id, nullif(ep.duration_s, 0))
  on conflict (session_id) do nothing;

  -- Verrou de ligne : les heartbeats simultanés d'une même session sont
  -- sérialisés, aucun double comptage concurrent n'est possible.
  select * into sess
    from public.watch_sessions
   where session_id = p_session_id
   for update;
  if not found then
    raise exception 'session introuvable';
  end if;

  -- Propriété et cohérence vérifiées AVANT toute modification et avant
  -- l'enregistrement de la clé d'idempotence. Aucune exception admin/créateur.
  if sess.user_id is distinct from auth.uid() then
    raise exception 'session appartenant à un autre utilisateur';
  end if;
  if sess.episode_id is distinct from p_episode_id then
    raise exception 'épisode incohérent avec la session';
  end if;

  -- Heartbeat périmé (réordonné par le réseau) : ignoré sans modification.
  if p_seq <= sess.last_seq then
    return jsonb_build_object('ok', true, 'duplicate', true, 'stale', true,
                              'watched_s', sess.watched_s);
  end if;

  -- Idempotence : un seq déjà reçu ne modifie rien.
  insert into public.watch_heartbeats (idempotency_key, session_id, seq)
  values (p_session_id::text || ':' || p_seq::text, p_session_id, p_seq)
  on conflict (idempotency_key) do nothing
  returning true into inserted;
  if inserted is null then
    return jsonb_build_object('ok', true, 'duplicate', true,
                              'watched_s', sess.watched_s);
  end if;

  -- Temps crédité = temps de lecture réellement observé par le serveur,
  -- intervalle par intervalle, jamais le simple temps écoulé :
  -- - premier heartbeat : au plus 20 s (il arrive après ~15 s de lecture) ;
  -- - heartbeat suivant dans les 45 s (rythme normal 15 s, retard réseau
  --   toléré) : au plus le temps réel depuis le heartbeat précédent,
  --   plafonné à 20 s par intervalle ;
  -- - trou de plus de 45 s (pause longue, reconnexion, heartbeat très
  --   retardé) : AUCUN crédit pour ce trou, la pause n'est jamais convertie
  --   en temps regardé et aucun rattrapage fictif n'est possible ; le
  --   crédit reprend normalement aux heartbeats suivants ;
  -- - envois rapprochés : temps réel quasi nul, donc crédit quasi nul,
  --   aucune tolérance ne s'accumule ;
  -- - borne cumulée de contrôle : jamais plus que le temps écoulé depuis
  --   started_at + 20 s une seule fois, jamais plus que la durée réelle
  --   de l'épisode (sinon 4 h maximum), jamais de recul (monotone).
  -- p_duration_s (client) est ignoré pour toutes les bornes.
  cap := least(coalesce(nullif(ep.duration_s, 0), 14400), 14400);
  gap_s := floor(extract(epoch from (now() - sess.last_heartbeat_at)))::integer;
  if sess.last_seq = 0 then
    credit_s := 20;
  elsif gap_s > 45 then
    credit_s := 0;
  else
    credit_s := least(greatest(gap_s, 0), 20);
  end if;
  allowed := least(
    sess.watched_s + credit_s,
    ceil(extract(epoch from (now() - sess.started_at)))::integer + 20,
    cap);
  watched := least(greatest(coalesce(p_watched_s, 0), sess.watched_s), allowed);
  watched := greatest(watched, sess.watched_s);
  maxpos := least(greatest(coalesce(p_max_position_s, 0), sess.max_position_s), cap);

  is_qualified := watched >= 30
                  or (ep.duration_s is not null and ep.duration_s > 0
                      and watched >= ep.duration_s / 2);
  is_completed := ep.duration_s is not null and ep.duration_s > 0
                  and maxpos >= ep.duration_s * 0.95
                  and watched >= ep.duration_s / 2;

  update public.watch_sessions
     set last_heartbeat_at = now(),
         last_seq = p_seq,
         position_s = least(greatest(coalesce(p_position_s, 0), 0), cap),
         watched_s = watched,
         max_position_s = maxpos,
         duration_s = coalesce(duration_s, nullif(ep.duration_s, 0)),
         qualified = is_qualified,
         completed = is_completed,
         finished = finished or coalesce(p_final, false)
   where session_id = p_session_id
     and user_id = auth.uid()
     and episode_id = p_episode_id;

  return jsonb_build_object('ok', true, 'duplicate', false,
                            'watched_s', watched,
                            'qualified', is_qualified,
                            'completed', is_completed);
end
$function$;

revoke all on function public.record_watch_heartbeat(uuid, uuid, integer, integer, integer, integer, integer, boolean)
  from public, anon;
grant execute on function public.record_watch_heartbeat(uuid, uuid, integer, integer, integer, integer, integer, boolean)
  to authenticated;
