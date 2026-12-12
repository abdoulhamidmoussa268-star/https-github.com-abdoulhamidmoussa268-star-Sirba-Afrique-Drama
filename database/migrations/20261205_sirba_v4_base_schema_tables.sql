-- SIRBA V4 - reconstruction des tables applicatives à partir du catalogue V3.
-- BROUILLON LOCAL NON APPLIQUÉ. Ne jamais exécuter sur V3.
-- Source: inspection read-only du schéma V3 le 05/12/2026.
-- Les données, utilisateurs Auth, MFA et objets Storage ne sont PAS copiés ici.
-- Les fonctions, politiques RLS, grants, triggers et buckets seront ajoutés dans
-- des migrations séparées après revue. Toutes les tables sont créées avec RLS activé.

begin;

create extension if not exists pgcrypto with schema extensions;

do $$ begin
  create type public.app_role as enum ('viewer', 'creator', 'admin');
exception when duplicate_object then null; end $$;

create sequence if not exists public.audit_logs_id_seq as bigint;
create sequence if not exists public.link_clicks_id_seq as bigint;
create sequence if not exists public.terms_acceptances_id_seq as bigint;
create sequence if not exists public.watch_events_id_seq as bigint;

create table if not exists public.audit_logs (
  id bigint default nextval('public.audit_logs_id_seq'::regclass) not null,
  actor uuid,
  action text not null,
  created_at timestamptz default now() not null,
  constraint audit_logs_pkey primary key (id)
);

-- Tables de base et tables référencées par les clés étrangères.
create table if not exists public.profiles (
  id uuid not null,
  email text,
  role public.app_role default 'viewer'::public.app_role not null,
  name text,
  whatsapp text,
  lang text default 'fr'::text not null,
  suspended boolean default false not null,
  referred_by uuid,
  created_at timestamptz default now() not null,
  constraint profiles_pkey primary key (id),
  constraint profiles_id_fkey foreign key (id) references auth.users(id) on delete cascade,
  constraint profiles_referred_by_fkey foreign key (referred_by) references public.profiles(id)
);

create table if not exists public.creator_applications (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  artist_name text not null,
  country text,
  social_link text not null,
  code text default upper(substr(encode(extensions.gen_random_bytes(6), 'hex'::text), 1, 8)) not null,
  code_verified boolean default false not null,
  whatsapp text,
  status text default 'pending'::text not null,
  refusal_reason text,
  created_at timestamptz default now() not null,
  constraint creator_applications_pkey primary key (id),
  constraint creator_applications_artist_name_check check (length(artist_name) <= 60),
  constraint creator_applications_social_link_check check (length(social_link) <= 200),
  constraint creator_applications_status_check check (status = any (array['pending'::text,'active'::text,'refused'::text])),
  constraint creator_applications_code_key unique (code),
  constraint creator_applications_user_id_key unique (user_id),
  constraint creator_applications_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade
);

create table if not exists public.series (
  id uuid default gen_random_uuid() not null,
  creator_id uuid not null,
  creator_name text,
  status text default 'draft'::text not null,
  genre text,
  lang text default 'fr'::text not null,
  seasons integer default 1 not null,
  planned_episodes integer default 10 not null,
  free_episodes integer default 3 not null,
  poster_path text,
  published_at timestamptz,
  created_at timestamptz default now() not null,
  constraint series_pkey primary key (id),
  constraint series_status_check check (status = any (array['draft'::text,'in_review'::text,'published'::text,'rejected'::text])),
  constraint series_planned_episodes_check check (planned_episodes >= 1 and planned_episodes <= 300),
  constraint series_free_episodes_check check (free_episodes >= 0 and free_episodes <= 300),
  constraint series_creator_id_fkey foreign key (creator_id) references public.profiles(id)
);

create table if not exists public.series_translations (
  series_id uuid not null,
  lang text not null,
  title text not null,
  synopsis text,
  constraint series_translations_pkey primary key (series_id,lang),
  constraint series_translations_title_check check (length(title) <= 80),
  constraint series_translations_synopsis_check check (length(synopsis) <= 400),
  constraint series_translations_series_id_fkey foreign key (series_id) references public.series(id) on delete cascade
);

create table if not exists public.episodes (
  id uuid default gen_random_uuid() not null,
  series_id uuid not null,
  season integer default 1 not null,
  number integer not null,
  duration_s integer,
  thumb_path text,
  has_video boolean default false not null,
  created_at timestamptz default now() not null,
  constraint episodes_pkey primary key (id),
  constraint episodes_number_check check (number > 0),
  constraint episodes_series_id_season_number_key unique (series_id,season,number),
  constraint episodes_series_id_fkey foreign key (series_id) references public.series(id) on delete cascade
);

create table if not exists public.episode_titles (
  episode_id uuid not null,
  lang text not null,
  title text not null,
  constraint episode_titles_pkey primary key (episode_id,lang),
  constraint episode_titles_title_check check (length(title) <= 80),
  constraint episode_titles_episode_id_fkey foreign key (episode_id) references public.episodes(id) on delete cascade
);

create table if not exists public.plans (
  id text not null,
  name text not null,
  price_xof integer not null,
  days integer not null,
  promo_percent integer default 0 not null,
  active boolean default true not null,
  constraint plans_pkey primary key (id),
  constraint plans_price_xof_check check (price_xof > 0),
  constraint plans_promo_percent_check check (promo_percent >= 0 and promo_percent <= 90)
);

create table if not exists public.settings (
  key text not null,
  value text not null,
  constraint settings_pkey primary key (key)
);

create table if not exists public.orders (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  plan_id text not null,
  amount_xof integer not null,
  reference text not null,
  series_id uuid,
  status text default 'pending'::text not null,
  created_at timestamptz default now() not null,
  provider_payment_id text,
  currency text default 'XOF'::text not null,
  country text,
  network text,
  checkout_url text,
  terms_accepted_at timestamptz,
  is_test boolean default false not null,
  updated_at timestamptz default now() not null,
  constraint orders_pkey primary key (id),
  constraint orders_reference_key unique (reference),
  constraint orders_status_check check (status = any (array['pending'::text,'paid'::text,'failed'::text,'cancelled'::text])),
  constraint orders_user_id_fkey foreign key (user_id) references public.profiles(id),
  constraint orders_plan_id_fkey foreign key (plan_id) references public.plans(id),
  constraint orders_series_id_fkey foreign key (series_id) references public.series(id)
);

create table if not exists public.payments (
  id uuid default gen_random_uuid() not null,
  order_id uuid not null,
  provider text not null,
  provider_ref text not null,
  amount_xof integer not null,
  status text not null,
  raw jsonb,
  created_at timestamptz default now() not null,
  charged numeric(14,2),
  net_amount numeric(14,2),
  fee numeric(14,2),
  constraint payments_pkey primary key (id),
  constraint payments_provider_ref_key unique (provider_ref),
  constraint payments_order_id_fkey foreign key (order_id) references public.orders(id)
);

create table if not exists public.subscriptions (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  plan_id text,
  starts_at timestamptz default now() not null,
  ends_at timestamptz not null,
  order_id uuid,
  constraint subscriptions_pkey primary key (id),
  constraint subscriptions_user_id_fkey foreign key (user_id) references public.profiles(id),
  constraint subscriptions_plan_id_fkey foreign key (plan_id) references public.plans(id),
  constraint subscriptions_order_id_fkey foreign key (order_id) references public.orders(id)
);

create table if not exists public.payout_requests (
  id uuid default gen_random_uuid() not null,
  creator_id uuid not null,
  amount_xof integer not null,
  mobile_money text not null,
  status text default 'pending'::text not null,
  created_at timestamptz default now() not null,
  paid_at timestamptz,
  constraint payout_requests_pkey primary key (id),
  constraint payout_requests_amount_xof_check check (amount_xof >= 1000),
  constraint payout_requests_mobile_money_check check (length(mobile_money) <= 30),
  constraint payout_requests_status_check check (status = any (array['pending'::text,'paid'::text,'refused'::text])),
  constraint payout_requests_creator_id_fkey foreign key (creator_id) references public.profiles(id)
);

create table if not exists public.creator_earnings (
  id uuid default gen_random_uuid() not null,
  creator_id uuid not null,
  order_id uuid,
  series_id uuid,
  amount_xof integer not null,
  created_at timestamptz default now() not null,
  constraint creator_earnings_pkey primary key (id),
  constraint creator_earnings_creator_id_fkey foreign key (creator_id) references public.profiles(id),
  constraint creator_earnings_order_id_fkey foreign key (order_id) references public.orders(id),
  constraint creator_earnings_series_id_fkey foreign key (series_id) references public.series(id)
);

create table if not exists public.creator_sessions (
  user_id uuid not null,
  day date default current_date not null,
  seconds integer default 0 not null,
  constraint creator_sessions_pkey primary key (user_id,day),
  constraint creator_sessions_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade
);

create table if not exists public.banners (
  id uuid default gen_random_uuid() not null,
  image_path text not null,
  caption text,
  series_id uuid,
  "position" integer default 0 not null,
  constraint banners_pkey primary key (id),
  constraint banners_series_id_fkey foreign key (series_id) references public.series(id) on delete set null
);

create table if not exists public.legal_pages (
  slug text not null,
  title text not null,
  body text not null,
  version integer default 1 not null,
  updated_at timestamptz default now() not null,
  constraint legal_pages_pkey primary key (slug),
  constraint legal_pages_title_check check (length(title) <= 120),
  constraint legal_pages_body_check check (length(body) <= 30000)
);

create table if not exists public.link_clicks (
  id bigint default nextval('public.link_clicks_id_seq'::regclass) not null,
  code text not null,
  visitor text not null,
  day date default current_date not null,
  created_at timestamptz default now() not null,
  constraint link_clicks_pkey primary key (id),
  constraint link_clicks_code_visitor_day_key unique (code,visitor,day),
  constraint link_clicks_visitor_check check (length(visitor) <= 40)
);

create table if not exists public.reports (
  id uuid default gen_random_uuid() not null,
  user_id uuid,
  series_id uuid,
  reason text not null,
  status text default 'open'::text not null,
  created_at timestamptz default now() not null,
  constraint reports_pkey primary key (id),
  constraint reports_reason_check check (length(reason) <= 200),
  constraint reports_series_id_fkey foreign key (series_id) references public.series(id) on delete cascade,
  constraint reports_user_id_fkey foreign key (user_id) references public.profiles(id)
);

create table if not exists public.revenue_ledger (
  id uuid default gen_random_uuid() not null,
  order_id uuid not null,
  net_xof numeric(14,2) not null,
  creator_pool_xof numeric(14,2) not null,
  platform_xof numeric(14,2) not null,
  share_percent integer not null,
  is_test boolean default false not null,
  status text default 'pool_pending'::text not null,
  created_at timestamptz default now() not null,
  constraint revenue_ledger_pkey primary key (id),
  constraint revenue_ledger_order_id_key unique (order_id),
  constraint revenue_ledger_status_check check (status = any (array['pool_pending'::text,'distributed'::text])),
  constraint revenue_ledger_order_id_fkey foreign key (order_id) references public.orders(id)
);

create table if not exists public.terms_acceptances (
  id bigint default nextval('public.terms_acceptances_id_seq'::regclass) not null,
  user_id uuid not null,
  slug text not null,
  version integer not null,
  accepted_at timestamptz default now() not null,
  constraint terms_acceptances_pkey primary key (id),
  constraint terms_acceptances_user_id_slug_version_key unique (user_id,slug,version),
  constraint terms_acceptances_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade
);

create table if not exists public.watch_events (
  id bigint default nextval('public.watch_events_id_seq'::regclass) not null,
  user_id uuid,
  episode_id uuid not null,
  seconds integer not null,
  created_at timestamptz default now() not null,
  constraint watch_events_pkey primary key (id),
  constraint watch_events_seconds_check check (seconds >= 1 and seconds <= 600),
  constraint watch_events_episode_id_fkey foreign key (episode_id) references public.episodes(id) on delete cascade,
  constraint watch_events_user_id_fkey foreign key (user_id) references public.profiles(id)
);

create table if not exists public.watchlist (
  user_id uuid not null,
  series_id uuid not null,
  constraint watchlist_pkey primary key (user_id,series_id),
  constraint watchlist_series_id_fkey foreign key (series_id) references public.series(id) on delete cascade,
  constraint watchlist_user_id_fkey foreign key (user_id) references public.profiles(id) on delete cascade
);

alter sequence public.audit_logs_id_seq owned by public.audit_logs.id;
alter sequence public.link_clicks_id_seq owned by public.link_clicks.id;
alter sequence public.terms_acceptances_id_seq owned by public.terms_acceptances.id;
alter sequence public.watch_events_id_seq owned by public.watch_events.id;

-- Index non implicites du schéma V3.
create unique index if not exists orders_provider_payment_uq on public.orders(provider_payment_id) where provider_payment_id is not null;
create unique index if not exists subs_order_uq on public.subscriptions(order_id) where order_id is not null;

-- RLS activé immédiatement sur chaque table exposée.
alter table public.profiles enable row level security;
alter table public.creator_applications enable row level security;
alter table public.series enable row level security;
alter table public.series_translations enable row level security;
alter table public.episodes enable row level security;
alter table public.episode_titles enable row level security;
alter table public.plans enable row level security;
alter table public.settings enable row level security;
alter table public.orders enable row level security;
alter table public.payments enable row level security;
alter table public.subscriptions enable row level security;
alter table public.payout_requests enable row level security;
alter table public.creator_earnings enable row level security;
alter table public.creator_sessions enable row level security;
alter table public.banners enable row level security;
alter table public.legal_pages enable row level security;
alter table public.link_clicks enable row level security;
alter table public.reports enable row level security;
alter table public.revenue_ledger enable row level security;
alter table public.terms_acceptances enable row level security;
alter table public.watch_events enable row level security;
alter table public.watchlist enable row level security;
alter table public.audit_logs enable row level security;

commit;
