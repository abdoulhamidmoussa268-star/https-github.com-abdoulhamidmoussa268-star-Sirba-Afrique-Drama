-- SIRBA V13: attribution des commissions et retraits sécurisés.
-- À examiner puis appliquer uniquement sur le projet de TEST sirba3 après sauvegarde.
-- Cette migration ne supprime aucune table ni aucune donnée.

alter table public.payout_requests
  add column if not exists payout_method text,
  add column if not exists payout_account text,
  add column if not exists admin_note text,
  add column if not exists fee_xof integer not null default 0,
  add column if not exists net_amount_xof integer;

update public.payout_requests
set payout_method = coalesce(payout_method, 'Mobile Money'),
    payout_account = coalesce(payout_account, mobile_money),
    net_amount_xof = coalesce(net_amount_xof, amount_xof)
where payout_method is null or payout_account is null or net_amount_xof is null;

create unique index if not exists creator_earnings_one_per_order
  on public.creator_earnings(order_id)
  where order_id is not null;

-- Décision commerciale validée par le propriétaire du projet : 49 % créateur / 51 % SIRBA.
update public.settings set value = '49' where key = 'creator_share_percent';

create or replace function public.request_payout_v13(amt integer, method text, account text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  uid uuid := auth.uid();
  available integer;
  new_id uuid;
begin
  if uid is null or not public.is_creator() then
    raise exception 'creator authentication required';
  end if;
  if amt is null or amt < 1000 then
    raise exception 'minimum payout is 1000 XOF';
  end if;
  if method is null or length(trim(method)) < 2 or length(method) > 40 then
    raise exception 'invalid payout method';
  end if;
  if account is null or length(trim(account)) < 5 or length(account) > 100 then
    raise exception 'invalid payout account';
  end if;

  -- Sérialise les demandes concurrentes du même créateur.
  perform 1 from public.profiles where id = uid for update;
  available := public.creator_balance(uid);
  if amt > available then
    raise exception 'insufficient available balance';
  end if;

  insert into public.payout_requests
    (creator_id, amount_xof, mobile_money, payout_method, payout_account, net_amount_xof)
  values
    (uid, amt, left(trim(account), 30), trim(method), trim(account), amt)
  returning id into new_id;

  insert into public.audit_logs(actor, action)
  values(uid, 'payout_requested');
  return new_id;
end
$function$;

create or replace function public.set_payout_status_v13(pid uuid, st text, why text default '', fee integer default 0)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  req public.payout_requests%rowtype;
begin
  if not public.is_admin() or st not in ('paid', 'refused') then
    raise exception 'admin only';
  end if;
  select * into req from public.payout_requests where id = pid for update;
  if not found or req.status <> 'pending' then
    raise exception 'payout request not pending';
  end if;
  if fee is null or fee < 0 or fee > req.amount_xof then
    raise exception 'invalid payout fee';
  end if;

  update public.payout_requests
  set status = st,
      paid_at = case when st = 'paid' then now() else null end,
      fee_xof = case when st = 'paid' then fee else 0 end,
      net_amount_xof = case when st = 'paid' then amount_xof - fee else amount_xof end,
      admin_note = nullif(left(trim(coalesce(why, '')), 240), '')
  where id = pid and status = 'pending';

  insert into public.audit_logs(actor, action)
  values(auth.uid(), 'payout_' || st);
end
$function$;

-- Paiement idempotent : une commission est créée uniquement si le profil acheteur
-- est attribué à un créateur actif. Le même ordre ne peut jamais créditer deux fois.
create or replace function public.confirm_payment(ref text, pid text, charged numeric, net numeric, cur text, raw jsonb)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  o public.orders%rowtype;
  d integer;
  st timestamptz;
  share integer;
  pool numeric;
  base numeric;
  referrer uuid;
  eligible boolean := false;
begin
  select * into o from public.orders where reference = ref for update;
  if not found then return 'order_not_found'; end if;
  if o.status = 'paid' then return 'already_paid'; end if;
  if o.provider_payment_id is distinct from pid then return 'payment_mismatch'; end if;
  if cur is distinct from o.currency then return 'currency_mismatch'; end if;

  insert into public.payments(order_id,provider,provider_ref,amount_xof,status,charged,net_amount,fee,raw)
  values(o.id,'saspay',pid,o.amount_xof,'SUCCESS',charged,net,
         greatest(coalesce(charged,0)-coalesce(net,0),0),raw)
  on conflict(provider_ref) do nothing;
  if not found then return 'already_paid'; end if;

  update public.orders set status='paid',updated_at=now() where id=o.id;
  select days into d from public.plans where id=o.plan_id;
  select coalesce(max(ends_at),now()) into st
  from public.subscriptions where user_id=o.user_id and ends_at>now();
  insert into public.subscriptions(user_id,plan_id,starts_at,ends_at,order_id)
  values(o.user_id,o.plan_id,st,st+make_interval(days=>d),o.id);

  select coalesce(nullif(value,'')::integer,49) into share
  from public.settings where key='creator_share_percent';
  share := coalesce(share,49);
  base := coalesce(net,o.amount_xof);
  pool := floor(base*share/100.0);

  insert into public.revenue_ledger(order_id,net_xof,creator_pool_xof,platform_xof,share_percent,is_test)
  values(o.id,base,pool,base-pool,share,o.is_test)
  on conflict(order_id) do nothing;

  if not o.is_test then
    select p.referred_by into referrer
    from public.profiles p where p.id=o.user_id;
    if referrer is not null then
      select exists(
        select 1 from public.creator_applications ca
        where ca.user_id=referrer and ca.status='active'
      ) into eligible;
    end if;
    if eligible and pool > 0 then
      insert into public.creator_earnings(creator_id,order_id,series_id,amount_xof)
      values(referrer,o.id,o.series_id,floor(pool)::integer)
      on conflict(order_id) where order_id is not null do nothing;
      update public.revenue_ledger set status='distributed' where order_id=o.id;
    end if;
  end if;

  insert into public.audit_logs(actor,action) values(null,'payment_confirmed');
  return 'activated';
end
$function$;

revoke all on function public.request_payout_v13(integer,text,text) from public, anon;
grant execute on function public.request_payout_v13(integer,text,text) to authenticated;
revoke all on function public.set_payout_status_v13(uuid,text,text,integer) from public, anon, authenticated;
grant execute on function public.set_payout_status_v13(uuid,text,text,integer) to authenticated;
revoke all on function public.confirm_payment(text,text,numeric,numeric,text,jsonb) from public, anon, authenticated;
grant execute on function public.confirm_payment(text,text,numeric,numeric,text,jsonb) to service_role;
