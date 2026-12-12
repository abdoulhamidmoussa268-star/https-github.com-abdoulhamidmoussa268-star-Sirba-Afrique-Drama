# SIRBA V13 — revenus créateurs, retraits et robustesse de session

## Base de travail
- Source : archive `SIRBA_V12_SECURITE_SASPAY(1).zip` reçue le 4 décembre 2026.
- V13 est une copie de travail ; V12 est conservée sans modification.
- Aucun déploiement Vercel n'a été effectué.
- Aucune migration n'a été exécutée sur Supabase.
- Aucun secret de paiement ni service-role n'est inclus.

## Changements préparés dans le code
1. Espace créateur : affichage des gains réellement enregistrés dans `creator_earnings`, du solde disponible, des retraits en attente et des sommes déjà versées.
2. Retraits : choix du moyen de réception et coordonnées ; historique avec statut et motif ; message explicite indiquant que les versements sont manuels et validés par SIRBA.
3. Administration : affichage des coordonnées de réception, validation avec frais de retrait saisis par l'administrateur, refus avec motif.
4. Connexion : écoute des événements d'authentification pour réagir à une modification du compte et nettoyer correctement l'état local après déconnexion ; conservation du stockage local Supabase existant et de la migration de l'ancienne clé.
5. Cache : nouvelle version du service worker et URLs de scripts versionnées pour éviter de conserver des scripts V12 dans le cache du téléphone.
6. La logique d'inscription par e-mail et de vidéos n'a pas été réécrite.

## Migration SQL fournie séparément
Le fichier `database/migrations/20261205_sirba_v13_creator_revenue_payout.sql` prépare :
- les colonnes de coordonnées, méthode, frais et montant net pour les retraits ;
- une unicité de commission par commande ;
- une répartition de 49 % créateur / 51 % SIRBA ;
- une attribution de la commission au créateur référent actif lors d'un paiement confirmé, non-test ;
- des demandes de retrait sérialisées pour empêcher deux demandes concurrentes de dépasser le solde ;
- une validation/refus administratif avec journal d'audit.

**Cette migration n'est pas appliquée.** Elle doit d'abord être testée sur `sirba3` après sauvegarde. Les commandes déjà payées sans référent ne sont pas rétroattribuées automatiquement.

## Vérifications exécutées
- `node --check` sur tous les fichiers JavaScript du site, des API et des tests : OK.
- Tests SasPay automatisés : 16/16 réussis.
- `vercel.json` : JSON valide.

## Ce qui n'est pas encore prouvé
- Connexion réelle après actualisation sur Android et sur réseau faible.
- Création effective des commissions par la migration V13.
- Retrait réel et cycle de validation sur Supabase.
- Paiement SasPay Sandbox avec le déploiement V13.

Ces parcours nécessitent l'application contrôlée de la migration sur le projet de test, puis un déploiement de prévisualisation. Aucun passage en production n'est autorisé par ce rapport.
