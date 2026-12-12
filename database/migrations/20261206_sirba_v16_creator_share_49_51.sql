-- SIRBA V16: restore the agreed revenue split: 49% creator / 51% platform.
-- Apply only after reviewing the live database and confirming the payment flow.
ALTER TABLE public.settings DROP CONSTRAINT IF EXISTS settings_creator_share_fixed_50;
ALTER TABLE public.settings DROP CONSTRAINT IF EXISTS settings_creator_share_fixed_49;
UPDATE public.settings SET value = '49' WHERE key = 'creator_share_percent';
INSERT INTO public.settings(key,value) VALUES ('creator_share_percent','49')
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
ALTER TABLE public.settings ADD CONSTRAINT settings_creator_share_fixed_49
  CHECK (key <> 'creator_share_percent' OR value = '49');

-- confirm_payment must use 49 for eligible, non-test creator revenue and preserve
-- the existing validation, idempotency and ledger logic from the current DB function.
-- Do not replace the live RPC with an unreviewed function body from an old archive.
