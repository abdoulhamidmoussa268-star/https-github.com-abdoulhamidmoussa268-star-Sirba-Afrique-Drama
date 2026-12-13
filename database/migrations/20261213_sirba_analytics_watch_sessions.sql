-- SIRBA — Analytics vidéo : sessions de lecture et heartbeats idempotents.
-- MIGRATION PRÉPARÉE, NON EXÉCUTÉE. Ne pas appliquer en production sans
-- l'autorisation explicite du propriétaire. Aucune donnée existante n'est
-- modifiée ni supprimée : seules de nouvelles tables/fonctions sont créées.
--
-- Principe :
-- - watch_sessions : une ligne par session de lecture (clic/démarrage,
--   temps réellement regardé en union d'intervalles, qualification serveur).
-- - watch_heartbeats : journal idempotent (clé session:seq unique) ; un
--   heartbeat renvoyé après reconnexion est ignoré, jamais double-compté.
-- - Le serveur ne fait pas confiance au navigateur : durée bornée par la
--   durée connue de l'épisode (ou 4 h max), watched_s monotone croissant,
--   qualification recalculée côté serveur, accès Premium vérifié (can_watch
--   ou créateur propriétaire / administrateur pour les aperçus).
-- - L'historique antérieur (watch_events) n'est pas converti : les anciennes
--   statistiques restent ce qu'elles sont, le suivi fin commence après
--   activation de cette migration et du nouveau lecteur.

create table if not exists public.watch_sessions (
  session_id uuid primary key,
  user_id uuid references public.profiles(id) on delete set null,
  episode_id uuid not null references public.episodes(id) on delete cascade,
  started_at timestamptz not null default now(),
  last_heartbeat_at timestamptz not null default now(),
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

-- Lecture : administrateur (dashboard) ou propriétaire de la session.
-- Aucune écriture directe depuis le navigateur : RPC security definer seule.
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
  cap integer;
  watched integer;
  maxpos integer;
  is_qualified boolean;
  is_completed boolean;
  inserted boolean;
begin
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

  -- Autorisation : même règle que la lecture (gratuit/Premium), plus
  -- l'aperçu du créateur propriétaire et de l'administrateur.
  if not (public.can_watch(p_episode_id)
          or ep.creator_id = auth.uid()
          or public.is_admin()) then
    raise exception 'lecture non autorisée';
  end if;

  -- Bornes serveur : jamais plus que la durée connue (sinon 4 h maximum).
  cap := coalesce(nullif(ep.duration_s, 0), nullif(p_duration_s, 0), 14400);
  cap := least(cap, 14400);
  watched := least(greatest(coalesce(p_watched_s, 0), 0), cap);

  insert into public.watch_sessions as ws (
    session_id, user_id, episode_id, position_s, watched_s, max_position_s,
    duration_s, qualified, completed, finished)
  values (
    p_session_id, auth.uid(), p_episode_id,
    least(greatest(coalesce(p_position_s, 0), 0), cap),
    watched,
    least(greatest(coalesce(p_max_position_s, 0), 0), cap),
    nullif(ep.duration_s, 0),
    false, false, coalesce(p_final, false))
  on conflict (session_id) do nothing;

  -- Idempotence : un seq déjà reçu ne modifie rien.
  insert into public.watch_heartbeats (idempotency_key, session_id, seq)
  values (p_session_id::text || ':' || p_seq::text, p_session_id, p_seq)
  on conflict (idempotency_key) do nothing
  returning true into inserted;
  if inserted is null then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  -- watched_s monotone : un heartbeat en retard ne fait jamais reculer
  -- le temps regardé ; qualification recalculée côté serveur.
  update public.watch_sessions ws
     set last_heartbeat_at = now(),
         position_s = least(greatest(coalesce(p_position_s, 0), 0), cap),
         watched_s = greatest(ws.watched_s, watched),
         max_position_s = greatest(ws.max_position_s,
                                   least(greatest(coalesce(p_max_position_s, 0), 0), cap)),
         duration_s = coalesce(ws.duration_s, nullif(ep.duration_s, 0)),
         finished = ws.finished or coalesce(p_final, false)
   where ws.session_id = p_session_id
     and ws.episode_id = p_episode_id
  returning ws.watched_s, ws.max_position_s into watched, maxpos;

  is_qualified := watched >= 30
                  or (ep.duration_s is not null and ep.duration_s > 0
                      and watched >= ep.duration_s / 2);
  is_completed := ep.duration_s is not null and ep.duration_s > 0
                  and maxpos >= ep.duration_s * 0.95;

  update public.watch_sessions
     set qualified = is_qualified, completed = is_completed
   where session_id = p_session_id;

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
