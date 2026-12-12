-- SIRBA V4: fonctions, droits EXECUTE et déclencheurs.
-- Brouillon local reconstruit depuis V3; non appliqué.
-- Pré-requis: tables V4 + enum app_role + durcissement des privilèges par défaut.
-- Les quatre fonctions sensibles de paiement/retrait/parrainage remplacées sont
-- dans la migration referral_commission_and_payouts.sql.

begin;

create or replace function public.my_role()
returns public.app_role
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $function$
  select role from public.profiles where id=auth.uid() and not suspended
$function$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $function$
  select coalesce(public.my_role()='admin' and (auth.jwt()->>'aal')='aal2',false)
$function$;

create or replace function public.is_creator()
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $function$
  select coalesce(public.my_role() in ('creator','admin'),false)
$function$;

create or replace function public.has_pass()
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $function$
  select exists(select 1 from public.subscriptions where user_id=auth.uid() and ends_at>now())
$function$;

create or replace function public.can_watch(ep uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $function$
  select exists(select 1 from public.episodes e join public.series s on s.id=e.series_id
                where e.id=ep and s.status='published'
                  and (e.number<=s.free_episodes or public.has_pass()))
$function$;

create or replace function public.owns_series(sid uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $function$
  select exists(select 1 from public.series where id=sid and creator_id=auth.uid())
$function$;

create or replace function public.owns_episode(eid uuid)
returns boolean
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $function$
  select exists(select 1 from public.episodes e join public.series s on s.id=e.series_id
                where e.id=eid and s.creator_id=auth.uid())
$function$;

create or replace function public.creator_balance(uid uuid)
returns integer
language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if auth.uid() is null then raise exception 'authentication required'; end if;
  if uid is distinct from auth.uid() and not public.is_admin() then raise exception 'forbidden'; end if;
  return coalesce((select sum(e.amount_xof) from public.creator_earnings e where e.creator_id=uid),0)
       - coalesce((select sum(p.amount_xof) from public.payout_requests p
                   where p.creator_id=uid and p.status<>'refused'),0);
end
$function$;

create or replace function public.creator_stats()
returns jsonb
language sql stable security definer
set search_path = pg_catalog, public, pg_temp
as $function$
  select jsonb_build_object(
    'clicks',(select count(*) from public.link_clicks l join public.creator_applications a on a.code=l.code where a.user_id=auth.uid()),
    'visitors',(select count(distinct visitor) from public.link_clicks l join public.creator_applications a on a.code=l.code where a.user_id=auth.uid()),
    'signups',(select count(*) from public.profiles where referred_by=auth.uid()),
    'views',coalesce((select jsonb_agg(jsonb_build_object('series',x.sid,'seconds',x.s))
      from (select s.id sid,sum(w.seconds) s from public.watch_events w
            join public.episodes e on e.id=w.episode_id join public.series s on s.id=e.series_id
            where s.creator_id=auth.uid() group by s.id) x),'[]'::jsonb),
    'balance',public.creator_balance(auth.uid()))
$function$;

create or replace function public.admin_stats()
returns jsonb
language plpgsql stable security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if not public.is_admin() then raise exception 'interdit'; end if;
  return jsonb_build_object(
    'users',(select count(*) from public.profiles),
    'passes',(select count(*) from public.subscriptions where ends_at>now()),
    'watch',coalesce((select jsonb_agg(jsonb_build_object('series',x.sid,'number',x.n,'seconds',x.s))
      from (select e.series_id sid,e.number n,sum(w.seconds) s from public.watch_events w
            join public.episodes e on e.id=w.episode_id group by e.series_id,e.number) x),'[]'::jsonb),
    'creators',coalesce((select jsonb_agg(jsonb_build_object(
      'uid',a.user_id,'name',a.artist_name,
      'clicks',(select count(*) from public.link_clicks l where l.code=a.code),
      'signups',(select count(*) from public.profiles p where p.referred_by=a.user_id),
      'seconds',coalesce((select sum(seconds) from public.creator_sessions c where c.user_id=a.user_id),0)))
      from public.creator_applications a where a.status='active'),'[]'::jsonb));
end
$function$;

create or replace function public.creator_tick()
returns void
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if public.is_creator() then
    insert into public.creator_sessions(user_id,seconds) values(auth.uid(),60)
    on conflict(user_id,day) do update set seconds=public.creator_sessions.seconds+60;
  end if;
end
$function$;

create or replace function public.grant_pass(uid uuid, d integer)
returns void
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if not public.is_admin() or d not between 1 and 365 then raise exception 'interdit'; end if;
  insert into public.subscriptions(user_id,ends_at) values(uid,now()+make_interval(days=>d));
  insert into public.audit_logs(actor,action) values(auth.uid(),'pass_granted');
end
$function$;

create or replace function public.approve_creator(app uuid)
returns void
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare u uuid;
begin
  if not public.is_admin() then raise exception 'interdit'; end if;
  update public.creator_applications set status='active' where id=app returning user_id into u;
  update public.profiles set role='creator' where id=u and role='viewer';
  insert into public.audit_logs(actor,action) values(auth.uid(),'creator_approved');
end
$function$;

create or replace function public.refuse_creator(app uuid, why text)
returns void
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if not public.is_admin() then raise exception 'interdit'; end if;
  update public.creator_applications set status='refused',refusal_reason=left(why,200) where id=app;
  insert into public.audit_logs(actor,action) values(auth.uid(),'creator_refused');
end
$function$;

create or replace function public.verify_code(app uuid)
returns void
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if not public.is_admin() then raise exception 'interdit'; end if;
  update public.creator_applications set code_verified=true where id=app;
end
$function$;

create or replace function public.set_series_status(sid uuid, st text)
returns void
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if not public.is_admin() or st not in ('published','rejected') then raise exception 'interdit'; end if;
  update public.series set status=st,published_at=case when st='published' then now() else published_at end where id=sid;
  insert into public.audit_logs(actor,action) values(auth.uid(),'series_'||st);
end
$function$;

create or replace function public.set_suspended(uid uuid, v boolean)
returns void
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if not public.is_admin() then raise exception 'interdit'; end if;
  update public.profiles set suspended=v where id=uid and role<>'admin';
end
$function$;

create or replace function public.track_click(c text, vid text)
returns void
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if exists(select 1 from public.creator_applications where code=c and status='active') then
    insert into public.link_clicks(code,visitor) values(c,left(vid,40)) on conflict do nothing;
  end if;
end
$function$;

create or replace function public.create_order(uid uuid, plan text, ctry text, net text)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare p public.plans%rowtype; o public.orders%rowtype;
begin
  select * into p from public.plans where id=plan and active;
  if not found then raise exception 'plan inconnu'; end if;
  select * into o from public.orders where user_id=uid and plan_id=plan and status='pending'
    and created_at>now()-interval '15 minutes' order by created_at desc limit 1;
  if found then
    if o.provider_payment_id is null then
      update public.orders set country=ctry,network=net,updated_at=now() where id=o.id returning * into o;
    end if;
    return to_jsonb(o);
  end if;
  insert into public.orders(user_id,plan_id,amount_xof,reference,country,network,terms_accepted_at,currency)
  values(uid,plan,round(p.price_xof*(100-p.promo_percent)/100.0)::int,gen_random_uuid()::text,ctry,net,now(),'XOF')
  returning * into o;
  return to_jsonb(o);
end
$function$;

create or replace function public.attach_payment(ref text, pid text, url text)
returns boolean
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  update public.orders set provider_payment_id=pid,checkout_url=nullif(url,''),updated_at=now()
  where reference=ref and status='pending' and provider_payment_id is null;
  return found;
end
$function$;

create or replace function public.fail_payment(ref text, st text)
returns void
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if st not in ('failed','cancelled') then raise exception 'statut invalide'; end if;
  update public.orders set status=st,updated_at=now() where reference=ref and status='pending';
end
$function$;

create or replace function public.guard_series()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if new.status<>old.status and not public.is_admin()
     and not (old.status in ('draft','rejected') and new.status='in_review') then
    raise exception 'statut non autorisé';
  end if;
  return new;
end
$function$;

create or replace function public.on_signup()
returns trigger
language plpgsql security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  insert into public.profiles(id,email) values(new.id,new.email);
  return new;
end
$function$;

-- Les triggers sont recréés seulement sur V4; aucune modification de auth.users V3.
drop trigger if exists t_signup on auth.users;
create trigger t_signup after insert on auth.users
for each row execute function public.on_signup();

drop trigger if exists t_guard on public.series;
create trigger t_guard before update on public.series
for each row execute function public.guard_series();

-- EXECUTE minimal: fonctions publiques nécessaires aux politiques de lecture/Storage.
revoke all on function public.my_role() from public, anon, authenticated, service_role;
revoke all on function public.is_admin() from public, anon, authenticated, service_role;
revoke all on function public.is_creator() from public, anon, authenticated, service_role;
revoke all on function public.has_pass() from public, anon, authenticated, service_role;
revoke all on function public.can_watch(uuid) from public, anon, authenticated, service_role;
revoke all on function public.owns_series(uuid) from public, anon, authenticated, service_role;
revoke all on function public.owns_episode(uuid) from public, anon, authenticated, service_role;
revoke all on function public.creator_balance(uuid) from public, anon, authenticated, service_role;
revoke all on function public.creator_stats() from public, anon, authenticated, service_role;
revoke all on function public.admin_stats() from public, anon, authenticated, service_role;
revoke all on function public.creator_tick() from public, anon, authenticated, service_role;
revoke all on function public.grant_pass(uuid,integer) from public, anon, authenticated, service_role;
revoke all on function public.approve_creator(uuid) from public, anon, authenticated, service_role;
revoke all on function public.refuse_creator(uuid,text) from public, anon, authenticated, service_role;
revoke all on function public.verify_code(uuid) from public, anon, authenticated, service_role;
revoke all on function public.set_series_status(uuid,text) from public, anon, authenticated, service_role;
revoke all on function public.set_suspended(uuid,boolean) from public, anon, authenticated, service_role;
revoke all on function public.track_click(text,text) from public, anon, authenticated, service_role;
revoke all on function public.create_order(uuid,text,text,text) from public, anon, authenticated, service_role;
revoke all on function public.attach_payment(text,text,text) from public, anon, authenticated, service_role;
revoke all on function public.fail_payment(text,text) from public, anon, authenticated, service_role;
revoke all on function public.guard_series() from public, anon, authenticated, service_role;
revoke all on function public.on_signup() from public, anon, authenticated, service_role;

grant execute on function public.my_role() to authenticated;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_creator() to authenticated;
grant execute on function public.has_pass() to authenticated;
grant execute on function public.can_watch(uuid) to anon, authenticated;
grant execute on function public.owns_series(uuid) to authenticated;
grant execute on function public.owns_episode(uuid) to authenticated;
grant execute on function public.creator_balance(uuid) to authenticated;
grant execute on function public.creator_stats() to authenticated;
grant execute on function public.admin_stats() to authenticated;
grant execute on function public.creator_tick() to authenticated;
grant execute on function public.grant_pass(uuid,integer) to authenticated;
grant execute on function public.approve_creator(uuid) to authenticated;
grant execute on function public.refuse_creator(uuid,text) to authenticated;
grant execute on function public.verify_code(uuid) to authenticated;
grant execute on function public.set_series_status(uuid,text) to authenticated;
grant execute on function public.set_suspended(uuid,boolean) to authenticated;
grant execute on function public.track_click(text,text) to anon, authenticated;
grant execute on function public.create_order(uuid,text,text,text) to service_role;
grant execute on function public.attach_payment(text,text,text) to service_role;
grant execute on function public.fail_payment(text,text) to service_role;

commit;
