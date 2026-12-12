-- SIRBA V4 : initialisation du compte administrateur principal.
-- À exécuter UNIQUEMENT après création du compte avec son adresse e-mail réelle.
-- Remplacer ADMIN_EMAIL_A_REMPLACER. Ne jamais donner le rôle admin à un compte inconnu.
-- L'accès au tableau admin exige ensuite l'activation MFA (AAL2).
begin;
do $$
declare v_email text := lower(trim('ADMIN_EMAIL_A_REMPLACER')); v_id uuid; v_count integer;
begin
  if v_email = 'admin_email_a_remplacer' or position('@' in v_email) < 2 then
    raise exception 'Remplacez ADMIN_EMAIL_A_REMPLACER par l’adresse exacte du propriétaire.';
  end if;
  select count(*), min(id::text)::uuid into v_count, v_id
  from auth.users where lower(email)=v_email;
  if v_count <> 1 then
    raise exception 'Le compte doit exister une seule fois dans Auth avant attribution admin.';
  end if;
  insert into public.profiles(id,email,role)
  values(v_id,v_email,'admin'::public.app_role)
  on conflict (id) do update set role='admin'::public.app_role, email=excluded.email;
  insert into public.audit_logs(actor,action) values(v_id,'initial_admin_provisioned');
end $$;
commit;
