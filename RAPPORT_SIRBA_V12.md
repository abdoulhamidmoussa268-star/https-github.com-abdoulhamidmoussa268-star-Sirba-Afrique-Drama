# SIRBA V12 — sécurité, inscription et paiements SasPay

## Objectif et périmètre
V12 part de l'archive V11. Les fonctions de séries, saisons, comptes, vidéos, stockage, navigation et tableaux de bord sont conservées. Aucun changement n'a été apporté au flux d'envoi des vidéos : ajouter une nouvelle animation de progression à ce flux risquait de modifier un processus déjà fragile. Les points de rupture du téléversement sont volontairement laissés intacts.

## Modifications du code
- SasPay est séparé en deux hôtes : Sandbox (`sandbox-api.saspay.me`) et Production (`api.saspay.me`).
- Le mode par défaut est Sandbox. Production exige explicitement `SASPAY_ENV=production`.
- Les préfixes de clé `sk_test_` et `sk_live_` doivent correspondre au mode choisi. Un décalage bloque l'appel avant création de commande.
- La vérification d'un paiement lit les champs de montant demandé, débité et net, y compris les variantes imbriquées dans `amounts`.
- L'accès Premium est refusé si le statut n'est pas SUCCESS, si la devise ou le montant demandé ne correspondent pas, ou si le montant net est absent/invalide.
- Le tableau de bord d'administration affiche le mode Sandbox/Production et signale une clé incompatible.
- Le formulaire d'inscription affiche un état « Enregistrement du compte… ». Après succès Auth, il indique que le compte est enregistré dans SIRBA et demande la confirmation e-mail si elle est activée.
- Le cache du service worker est versionné V12.
- Les points de chargement d'envoi de vidéo/série n'ont pas été modifiés.

## Vérifications Supabase effectuées
- Projet actif : `wdyztopscmeupgpbqght` (PostgreSQL 17).
- Les tables du schéma public restent protégées par RLS ; aucune politique ni donnée n'a été supprimée ou remplacée.
- Le déclencheur `auth.users` → `public.on_signup()` a été vérifié : il crée automatiquement une ligne `profiles` avec l'identifiant et l'e-mail du nouvel utilisateur. Une inscription Auth réussie exécute ce déclencheur dans la même transaction ; si l'insertion du profil échoue, l'inscription échoue également.
- Migration appliquée au backend : fixe `search_path` pour `create_order`, `attach_payment`, `confirm_payment` et `fail_payment` à `pg_catalog, public, pg_temp`. Aucun enregistrement utilisateur, série, épisode, paiement ou solde n'a été modifié.
- Les fonctions SECURITY DEFINER appelées par les politiques RLS et les flux d'application n'ont pas été révoquées en bloc : certaines sont nécessaires à la lecture des épisodes gratuits, aux politiques RLS et aux contrôles de rôle. Leurs contrôles internes ont été inspectés (rôle admin avec AAL2, identité `auth.uid()`, propriété créateur, etc.). Les alertes génériques restantes doivent être lues fonction par fonction, pas supprimées à l'aveugle.

## Limites de sécurité à connaître
- Le projet Supabase est sur le plan Free. La protection Supabase contre les mots de passe compromis (HaveIBeenPwned) est réservée aux plans Pro et supérieurs selon la documentation Supabase. Elle ne peut donc pas être activée depuis ce projet sans changement de plan. L'interface SIRBA impose déjà 8 caractères minimum à l'inscription, mais cette vérification front-end seule ne remplace pas le contrôle serveur.
- `track_click` reste appelable sans connexion pour permettre le suivi des liens de créateurs. La contrainte d'unicité évite les doublons pour le même couple code/visiteur, mais l'identifiant visiteur est fourni par le navigateur et peut être renouvelé. Une limitation robuste par IP nécessite un service de rate-limit dédié ; elle est laissée pour une étape distincte afin de ne pas casser les liens de parrainage existants.
- Les fonctions SECURITY DEFINER nécessaires à RLS et aux opérations d'administration conservent leurs droits ciblés et leurs contrôles internes. L'avertissement de l'advisor Supabase peut donc encore mentionner ces fonctions même si l'accès anonyme aux fonctions d'administration est refusé.
- Aucun vrai paiement n'a été exécuté. Les tests utilisent un fournisseur et Supabase simulés. Aucun nouveau compte de test n'a été créé dans la base de production : le déclencheur d'inscription a été vérifié en lecture seule.

## Résultats des tests locaux
- Syntaxe JavaScript Node vérifiée sur les fichiers serveur et client.
- Tests SasPay automatisés : 16/16 réussis (tests simulés, pas un paiement réel).
- Configuration Vercel JSON valide.
- Le ZIP est préparé à la racine pour téléversement Vercel.

## Configuration requise avant les essais Sandbox
Aucune variable d'environnement n'est configurée actuellement sur le projet Vercel `sirba.` (contrôle du 2 décembre 2026). Aucune clé SasPay ni clé `service_role` n'est incluse dans l'archive. Les variables doivent être ajoutées directement dans Vercel, selon `DEPLOIEMENT-PAIEMENTS.md`. Les paiements réels ne doivent pas être activés avant les tests Sandbox et une validation explicite.

## Déploiement recommandé
1. Déployer l'archive sur un projet Vercel de test séparé.
2. Tester sur téléphone Android : création de compte, e-mail de confirmation, connexion, actualisation, catalogue, saisons, lecture vidéo.
3. Tester SasPay Sandbox après ajout des secrets dans Vercel.
4. Ne promouvoir sur le domaine officiel qu'après vérification des parcours essentiels.

**Important :** ne jamais exécuter `database/schema.sql` sur la base Supabase existante. C'est un ancien schéma de prototype, pas une migration V12.
