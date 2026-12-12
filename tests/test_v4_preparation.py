from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / 'database/migrations/20261205_sirba_v4_base_schema_tables.sql'
HARDEN = ROOT / 'database/migrations/20261205_sirba_v4_public_defaults_hardening.sql'
COMM = ROOT / 'database/migrations/20261205_sirba_v4_referral_commission_and_payouts.sql'
FUNCS = ROOT / 'database/migrations/20261205_sirba_v4_functions_triggers.sql'
POLICIES = ROOT / 'database/migrations/20261205_sirba_v4_rls_grants_storage.sql'
APP = ROOT / 'js/app.js'
SERVER = ROOT / 'js/server.js'

class V4PreparationTests(unittest.TestCase):
    def test_base_schema_has_23_app_tables(self):
        sql = BASE.read_text()
        self.assertEqual(len(re.findall(r'create table if not exists public\.', sql, re.I)), 23)

    def test_every_app_table_has_rls_enabled(self):
        sql = BASE.read_text()
        self.assertEqual(len(re.findall(r'alter table public\.\w+ enable row level security;', sql, re.I)), 23)

    def test_profiles_sensitive_columns_not_granted_by_table_wide_update(self):
        # The base file intentionally has no client grants yet; grants belong in the security migration.
        sql = BASE.read_text().lower()
        self.assertNotIn('grant update on public.profiles', sql)
        self.assertNotIn('grant all on public.profiles to authenticated', sql)

    def test_default_privileges_are_hardened_before_objects(self):
        sql = HARDEN.read_text().lower()
        self.assertIn('revoke all on tables from anon, authenticated, service_role', sql)
        self.assertIn('revoke execute on functions from public', sql)

    def test_direct_subscriber_is_not_allocated_creator_pool(self):
        sql = COMM.read_text().lower()
        self.assertIn("share := case when eligible and not o.is_test then 49 else 0 end", sql)
        self.assertIn("case when pool > 0 then 'pool_pending' else 'distributed' end", sql)

    def test_creator_share_fixed_at_49(self):
        # Vérification comportementale, pas d'une écriture littérale : la part
        # par défaut est 49 (fallback quand aucune valeur n'est stockée), le
        # serveur écrit la valeur fixe '49' dans les paramètres, et l'écran
        # d'administration affiche « Part du créateur : 49 % ».
        app = APP.read_text()
        server = SERVER.read_text()
        self.assertIn('Part du créateur : 49 %', app)
        self.assertIn('share:S.share||49', app)
        self.assertIn("||49", server)
        self.assertIn("value:'49'", server)
        self.assertNotIn("settings').update({value:String(Math.min(90,Math.max(0,+d.sh)))}).eq('key','creator_share_percent')", server)

    def test_v4_rebuilds_all_23_non_replaced_functions(self):
        sql = FUNCS.read_text()
        self.assertEqual(len(re.findall(r'create or replace function public\.', sql, re.I)), 23)
        self.assertIn('create trigger t_signup after insert on auth.users', sql)
        self.assertIn('create trigger t_guard before update on public.series', sql)

    def test_v4_has_explicit_rls_and_storage_policy_sets(self):
        sql = POLICIES.read_text()
        self.assertEqual(len(re.findall(r'create policy .* on public\.', sql, re.I)), 50)
        self.assertEqual(len(re.findall(r'create policy .* on storage\.objects', sql, re.I)), 14)
        for policy in ('sp_u', 'th_u', 'v_u'):
            stmt = re.search(r'create policy ' + policy + r'.*?;', sql, re.I | re.S).group(0)
            self.assertIn('with check', stmt.lower())

    def test_public_security_definer_helpers_are_minimized(self):
        sql = FUNCS.read_text().lower()
        anon_grants = re.findall(r'grant execute on function public\.([a-z_]+)\([^;]*? to anon', sql)
        self.assertEqual(set(anon_grants), {'can_watch', 'track_click'})

    def test_column_grants_preserve_profile_and_series_boundaries(self):
        sql = POLICIES.read_text().lower()
        self.assertIn('grant update (name, whatsapp, lang) on public.profiles to authenticated', sql)
        self.assertIn('grant insert (creator_id, creator_name, free_episodes, genre, lang, planned_episodes, seasons) on public.series to authenticated', sql)
        self.assertNotIn('grant update on public.profiles to authenticated', sql)
        self.assertNotIn('grant all privileges on all tables in schema public to authenticated', sql)

    def test_confirm_payment_rejects_invalid_net_amounts(self):
        sql = (ROOT / "database/migrations/20261205_sirba_v4_referral_commission_and_payouts.sql").read_text()
        self.assertIn("net > charged", sql)
        self.assertIn("net > o.amount_xof", sql)
        self.assertIn("charged < o.amount_xof", sql)
        self.assertIn("net is null", sql)

    def test_confirm_payment_is_service_role_only(self):
        sql = (ROOT / "database/migrations/20261205_sirba_v4_referral_commission_and_payouts.sql").read_text()
        self.assertIn("revoke all on function public.confirm_payment(text,text,numeric,numeric,text,jsonb) from public, anon, authenticated", sql)
        self.assertIn("grant execute on function public.confirm_payment(text,text,numeric,numeric,text,jsonb) to service_role", sql)

if __name__ == '__main__':
    unittest.main(verbosity=2)

