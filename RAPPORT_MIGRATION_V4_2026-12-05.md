# SIRBA V4 — état réel de migration au 05/12/2026

## Base V4
Projet Supabase : `aldxavtrokbfxwjpdtwx` (`sirba-v4-production`, eu-west-3).

Les six migrations suivantes sont appliquées avec succès :
1. `20261205_sirba_v4_public_defaults_hardening`
2. `20261205_sirba_v4_base_schema_tables`
3. `20261205_sirba_v4_functions_triggers`
4. `20261205_sirba_v4_referral_commission_and_payouts`
5. `20261205_sirba_v4_rls_grants_storage`
6. `20261205_sirba_v4_seed_independent_data`

Vérifications réelles après migration :
- 23 tables publiques, 23 avec RLS activé.
- 27 fonctions publiques et 2 triggers (`t_signup`, `t_guard`).
- 50 politiques RLS publiques et 14 politiques Storage.
- 4 buckets présents : banners (public, 4 MiB), posters (public, 3 MiB), thumbs (public, 2 MiB), videos (privé, 50 MiB).
- 81 contraintes de base V3 retrouvées sans différence, plus la contrainte de verrouillage de la part créateur à 49 %.
- Les 150 colonnes des 23 tables V3 existent dans V4 avec mêmes types, nullabilité et valeurs par défaut. V4 ajoute seulement cinq colonnes de retrait prévues.
- Les 23 fonctions non remplacées ont des définitions équivalentes à V3 après normalisation.
- `confirm_payment`, `create_order`, `attach_payment` et `fail_payment` sont réservées à `service_role`.
- `is_admin()` conserve le contrôle MFA `aal2`.
- Aucun problème critique Supabase détecté. Les avertissements restants concernent les deux RPC publiques prévues et des optimisations de performance RLS.

## Données qui ne sont PAS encore migrées
V3 contient encore les données opérationnelles. Dernier comptage lu : 3 comptes Auth, 3 profils, 49 séries, 39 traductions, 17 épisodes, 14 titres d'épisode, 2 plans, 3 commandes, 1 paiement, 1 abonnement, 22 événements de visionnage, 6 sessions créateur, 1 bannière, 1 signalement, 12 clics, 18 journaux, 1 ligne de grand livre et 2 acceptations des conditions.

V3 Storage contient 38 objets : 3 bannières, 15 affiches, 6 miniatures et 14 vidéos. Les buckets V4 sont créés mais les fichiers ne sont pas encore transférés.

Les comptes Auth, identités, profils, séries, épisodes, commandes, abonnements et fichiers Storage ne sont donc pas encore transférés. La tentative de transfert direct des données Auth par SQL a été bloquée par les contrôles de sécurité et n'a pas été exécutée. La voie sûre restante est un export/import officiel Supabase ou un transfert Auth via les outils Admin/CLI pris en charge. Les sessions existantes ne seront pas conservées; l'administrateur devra réenrôler son MFA dans V4.

## Candidat applicatif V4
- Le code client et serveur pointe maintenant vers le projet Supabase V4.
- Le stockage de session et le cache local utilisent des clés V4 séparées; aucun jeton V3 n'est réutilisé.
- La clé publique V4 est intégrée comme clé publique uniquement. Aucune clé `service_role` ou clé SasPay n'est incluse dans le code.
- L'interface applique 49 % fixe au créateur référent et 51 % à SIRBA; les abonnements directs reviennent à 100 % à SIRBA.
- Contrôles locaux : 16/16 tests SasPay et 12/12 tests statiques réussis (28/28); fichiers JavaScript vérifiés par `node --check`; `vercel.json` valide.

## État du déploiement
- Aucun déploiement V4 n'a été effectué.
- Le domaine de production reste sur le projet Vercel `sirba_4` et ne doit pas être basculé tant que les données Auth, les données applicatives et les 38 objets Storage ne sont pas transférés et testés.
- Les variables Vercel du projet `sirba_4` sont actuellement absentes. Avant un déploiement, il faudra définir `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `APP_URL` et les variables SasPay nécessaires. La clé service_role doit être copiée directement depuis les paramètres du projet Supabase V4 vers Vercel, jamais dans le navigateur ni dans un dépôt.

## Règle de sécurité
V3 n'a pas été modifiée. Ne pas déployer le candidat applicatif sur le domaine de production avant la fin du transfert et des tests de connexion, de lecture vidéo, de paiement Sandbox, de retrait et d'administration MFA.
