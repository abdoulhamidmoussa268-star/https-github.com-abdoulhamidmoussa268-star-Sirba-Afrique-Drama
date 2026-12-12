-- ATTENTION — LEGACY REFERENCE ONLY. Ce schéma est une ancienne base prototype et NE CORRESPOND PAS au schéma Supabase actuellement utilisé par SIRBA. NE PAS L’EXÉCUTER sur le projet existant : il peut échouer sur des objets déjà présents et ne contient pas toutes les tables/fonctions actuelles. Toute évolution de la base doit passer par une migration vérifiée.
-- Principe : RLS sur TOUTES les tables. Les écritures sensibles (paiements, abonnements, gains, journal)
-- se font uniquement côté serveur avec la clé service_role (jamais dans le navigateur).
create extension if not exists pgcrypto;
create type app_role as enum ('viewer','creator','admin');

create table profiles(id uuid primary key references auth.users on delete cascade, role app_role not null default 'viewer',
  name text, phone text, whatsapp text, lang text not null default 'fr', suspended boolean not null default false, created_at timestamptz not null default now());
create function my_role() returns app_role language sql security definer stable set search_path=public as $$select role from profiles where id=auth.uid() and not suspended$$;
create function is_admin() returns boolean language sql security definer stable set search_path=public as $$select coalesce(my_role()='admin',false)$$;
create function is_creator() returns boolean language sql security definer stable set search_path=public as $$select coalesce(my_role() in ('creator','admin'),false)$$;
create function on_signup() returns trigger language plpgsql security definer set search_path=public as $$begin insert into profiles(id,phone) values(new.id,new.phone);return new;end$$;
create trigger t_signup after insert on auth.users for each row execute function on_signup();

create table creator_applications(id uuid primary key default gen_random_uuid(), user_id uuid not null unique references profiles on delete cascade,
  artist_name text not null, country text, social_link text not null, verification_code text not null, whatsapp text,
  status text not null default 'pending' check(status in('pending','active','refused')), refusal_reason text, reviewed_by uuid references profiles, created_at timestamptz not null default now());
create table series(id uuid primary key default gen_random_uuid(), creator_id uuid not null references profiles, status text not null default 'draft' check(status in('draft','in_review','published','rejected')),
  genre text, lang text not null default 'fr', seasons int not null default 1, planned_episodes int not null default 10, free_episodes int not null default 3 check(free_episodes>=0),
  poster_path text, featured boolean not null default false, published_at timestamptz, created_at timestamptz not null default now());
create table series_translations(series_id uuid references series on delete cascade, lang text, title text not null, synopsis text, primary key(series_id,lang));
create table episodes(id uuid primary key default gen_random_uuid(), series_id uuid not null references series on delete cascade, season int not null default 1, number int not null,
  duration_s int, thumb_path text, status text not null default 'draft', unique(series_id,season,number));
create table episode_titles(episode_id uuid references episodes on delete cascade, lang text, title text not null, primary key(episode_id,lang));
-- Chemin de la vidéo isolé : jamais lisible par les clients. Le serveur crée des URL signées après contrôle (voir can_watch).
create table episode_media(episode_id uuid primary key references episodes on delete cascade, video_path text not null);

create table plans(id text primary key, name text not null, price_xof int not null check(price_xof>0), days int not null, promo_percent int not null default 0 check(promo_percent between 0 and 90), active boolean not null default true);
insert into plans values('w','Semaine',1200,7,0,true),('m','Mois',3000,30,0,true);
create table settings(key text primary key, value text not null); insert into settings values('creator_share_percent','49');
create table orders(id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles, plan_id text not null references plans, amount_xof int not null,
  reference text not null unique, series_id uuid references series, status text not null default 'pending' check(status in('pending','paid','failed')), created_at timestamptz not null default now());
create table payments(id uuid primary key default gen_random_uuid(), order_id uuid not null references orders, provider text not null, provider_ref text not null unique, amount_xof int not null, status text not null, raw jsonb, created_at timestamptz not null default now());
create table subscriptions(id uuid primary key default gen_random_uuid(), user_id uuid not null references profiles, plan_id text not null references plans, starts_at timestamptz not null, ends_at timestamptz not null);
create function has_pass() returns boolean language sql security definer stable set search_path=public as $$select exists(select 1 from subscriptions where user_id=auth.uid() and ends_at>now())$$;
create function can_watch(ep uuid) returns boolean language sql security definer stable set search_path=public as $$
  select exists(select 1 from episodes e join series s on s.id=e.series_id where e.id=ep and s.status='published' and (e.number<=s.free_episodes or has_pass()))$$;

create table watchlist(user_id uuid references profiles on delete cascade, series_id uuid references series on delete cascade, primary key(user_id,series_id));
create table watch_progress(user_id uuid references profiles on delete cascade, episode_id uuid references episodes on delete cascade, position_s int not null default 0, updated_at timestamptz not null default now(), primary key(user_id,episode_id));
create table watch_events(id bigserial primary key, user_id uuid references profiles, episode_id uuid not null references episodes on delete cascade, seconds int not null check(seconds between 1 and 600), created_at timestamptz not null default now());
create table creator_sessions(user_id uuid references profiles on delete cascade, day date not null default current_date, seconds int not null default 0, primary key(user_id,day));
create table creator_earnings(id uuid primary key default gen_random_uuid(), creator_id uuid not null references profiles, order_id uuid references orders, series_id uuid references series, amount_xof int not null, created_at timestamptz not null default now());
create table payout_requests(id uuid primary key default gen_random_uuid(), creator_id uuid not null references profiles, amount_xof int not null check(amount_xof>=1000), mobile_money text not null,
  status text not null default 'pending' check(status in('pending','paid','refused')), created_at timestamptz not null default now(), paid_at timestamptz);
create table banners(id uuid primary key default gen_random_uuid(), image_path text not null, caption text, series_id uuid references series, position int not null default 0);
create table reports(id uuid primary key default gen_random_uuid(), user_id uuid references profiles, series_id uuid references series, reason text not null check(length(reason)<=200), status text not null default 'open', created_at timestamptz not null default now());
create table audit_logs(id bigserial primary key, actor uuid references profiles, action text not null, created_at timestamptz not null default now());

-- ===== RLS =====
do $$declare t text;begin for t in select tablename from pg_tables where schemaname='public' loop execute format('alter table %I enable row level security',t);end loop;end$$;
create policy p_sel on profiles for select using(id=auth.uid() or is_admin());
create policy p_upd on profiles for update using(id=auth.uid()) with check(id=auth.uid() and role=my_role() and suspended=false);   -- impossible de changer son rôle
create policy p_adm on profiles for update using(is_admin());
create policy ca_sel on creator_applications for select using(user_id=auth.uid() or is_admin());
create policy ca_ins on creator_applications for insert with check(user_id=auth.uid() and status='pending');
create policy ca_adm on creator_applications for update using(is_admin());
create policy s_pub on series for select using(status='published' or creator_id=auth.uid() or is_admin());
create policy s_ins on series for insert with check(creator_id=auth.uid() and is_creator() and status in('draft','in_review') and featured=false);
create policy s_upd on series for update using(creator_id=auth.uid() and status<>'published' or is_admin()) with check(is_admin() or (creator_id=auth.uid() and status in('draft','in_review') and featured=false));
create policy st_sel on series_translations for select using(exists(select 1 from series s where s.id=series_id and (s.status='published' or s.creator_id=auth.uid() or is_admin())));
create policy st_w on series_translations for all using(exists(select 1 from series s where s.id=series_id and (s.creator_id=auth.uid() or is_admin()))) with check(exists(select 1 from series s where s.id=series_id and (s.creator_id=auth.uid() or is_admin())));
create policy e_sel on episodes for select using(exists(select 1 from series s where s.id=series_id and (s.status='published' or s.creator_id=auth.uid() or is_admin())));
create policy e_w on episodes for all using(exists(select 1 from series s where s.id=series_id and (s.creator_id=auth.uid() or is_admin()))) with check(exists(select 1 from series s where s.id=series_id and (s.creator_id=auth.uid() or is_admin())));
create policy et_sel on episode_titles for select using(exists(select 1 from episodes e join series s on s.id=e.series_id where e.id=episode_id and (s.status='published' or s.creator_id=auth.uid() or is_admin())));
create policy et_w on episode_titles for all using(exists(select 1 from episodes e join series s on s.id=e.series_id where e.id=episode_id and (s.creator_id=auth.uid() or is_admin()))) with check(exists(select 1 from episodes e join series s on s.id=e.series_id where e.id=episode_id and (s.creator_id=auth.uid() or is_admin())));
-- episode_media : aucune policy = inaccessible aux clients (service_role uniquement).
create policy pl_sel on plans for select using(active or is_admin()); create policy pl_adm on plans for all using(is_admin()) with check(is_admin());
create policy set_adm on settings for all using(is_admin()) with check(is_admin());
create policy o_sel on orders for select using(user_id=auth.uid() or is_admin());      -- création / mise à jour : serveur seulement
create policy pay_adm on payments for select using(is_admin());
create policy sub_sel on subscriptions for select using(user_id=auth.uid() or is_admin());
create policy wl on watchlist for all using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy wp on watch_progress for all using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy we_ins on watch_events for insert with check(user_id=auth.uid()); create policy we_sel on watch_events for select using(is_admin());
create policy cs_adm on creator_sessions for select using(is_admin() or user_id=auth.uid());
create policy ce_sel on creator_earnings for select using(creator_id=auth.uid() or is_admin());
create policy po_sel on payout_requests for select using(creator_id=auth.uid() or is_admin());
create policy po_ins on payout_requests for insert with check(creator_id=auth.uid() and is_creator() and status='pending');
create policy po_adm on payout_requests for update using(is_admin());
create policy b_sel on banners for select using(true); create policy b_adm on banners for all using(is_admin()) with check(is_admin());
create policy r_ins on reports for insert with check(user_id=auth.uid()); create policy r_sel on reports for select using(is_admin()); create policy r_adm on reports for update using(is_admin());
create policy al_sel on audit_logs for select using(is_admin());
-- Stockage : créer les buckets 'posters' et 'thumbs' (publics) et 'videos' (PRIVÉ, URL signées seulement).
