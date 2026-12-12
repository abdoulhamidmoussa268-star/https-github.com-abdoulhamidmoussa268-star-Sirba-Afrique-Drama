-- SIRBA V4 : durcissement des privilèges par défaut du schéma public.
-- BROUILLON NON APPLIQUÉ. À exécuter uniquement sur V4, avant la création des tables/fonctions applicatives.
-- Ne jamais exécuter sur V3.
-- Les objets applicatifs recevront ensuite des GRANT explicites, table par table et fonction par fonction.

-- Les nouvelles tables publiques ne doivent pas devenir automatiquement accessibles
-- à anon/authenticated/service_role simplement parce qu'elles sont créées.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated, service_role;

-- Les nouvelles séquences ne doivent pas être utilisables par défaut.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;

-- Les fonctions ne doivent pas être appelables par défaut via la Data API.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated, service_role;

-- PostgreSQL accorde EXECUTE à PUBLIC par défaut sur les nouvelles fonctions.
-- Retirer ce droit globalement pour les fonctions créées par postgres; les fonctions
-- nécessaires seront explicitement accordées dans les migrations de schéma.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- Les droits USAGE du schéma restent nécessaires aux clients qui utilisent la Data API.
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
