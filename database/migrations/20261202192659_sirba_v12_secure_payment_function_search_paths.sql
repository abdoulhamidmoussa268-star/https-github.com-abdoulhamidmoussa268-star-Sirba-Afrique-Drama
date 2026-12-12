-- Déjà appliquée au projet Supabase sirba le 2026-12-02.
-- Renforce le search_path des fonctions serveur de paiement sans changer leurs droits ni leur logique.
alter function public.create_order(uuid, text, text, text)
  set search_path = pg_catalog, public, pg_temp;

alter function public.attach_payment(text, text, text)
  set search_path = pg_catalog, public, pg_temp;

alter function public.confirm_payment(text, text, numeric, numeric, text, jsonb)
  set search_path = pg_catalog, public, pg_temp;

alter function public.fail_payment(text, text)
  set search_path = pg_catalog, public, pg_temp;
