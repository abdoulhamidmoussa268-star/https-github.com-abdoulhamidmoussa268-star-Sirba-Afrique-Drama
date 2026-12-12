# SIRBA — version de test Vercel

## Architecture
- Interface web statique : HTML, CSS et JavaScript.
- Hébergement et déploiement : **Vercel uniquement**.
- Comptes, catalogue, profils, créateurs et médias : Supabase.
- Vidéos : bucket privé Supabase `videos`, accès par URL signée et règles RLS.
- Paiements : fonctions serveur `/api/*` avec séparation Sandbox/Production SasPay ; aucune clé secrète n'est incluse dans cette archive.

## Déploiement
Déployer le contenu de cette archive à la racine du projet Vercel de test. Le fichier `vercel.json` contient les en-têtes de sécurité et les règles anti-cache pour les fichiers de l’application.

## Connexion
La connexion utilise l’adresse e-mail et le mot de passe Supabase. Le code est configuré pour conserver la session dans le stockage local du navigateur et la restaurer au chargement ; le résultat doit être confirmé par un essai réel après déploiement. Aucun SMS ni numéro de téléphone n’est demandé.

## Important pour la base de données
Ne pas exécuter le fichier `database/schema.sql` sur le projet Supabase existant : il s’agit d’un ancien schéma de référence incomplet. Voir `LISEZ-MOI-BASE.md`. Aucune donnée Supabase n’est modifiée par le déploiement de cette archive.

## Limites encore identifiées
- Les notifications push ne sont pas implémentées.
- La mise en avant de séries est automatique ; le choix manuel n’est pas disponible.
- La suppression de compte depuis l’interface est désactivée pour éviter une suppression locale trompeuse.
- Les paiements SasPay nécessitent encore la configuration des variables d’environnement Vercel et des essais Sandbox ; ils ne sont pas activés tant que ces secrets ne sont pas renseignés.


## Version V11
Cette archive ajoute l’affichage par saisons, le choix de saison dans le formulaire créateur et un squelette de chargement initial. Voir `RAPPORT_SIRBA_V11.md`. Le site de production n’a pas été modifié. Déployer d’abord sur un projet Vercel de prévisualisation. Ne pas exécuter `database/schema.sql` sur la base Supabase existante.


## Version V12
Consulte `RAPPORT_SIRBA_V12.md` pour le détail des changements sécurité/inscription/SasPay et `DEPLOIEMENT-PAIEMENTS.md` pour la configuration Sandbox. Le mode Sandbox est le défaut ; ne configure aucune clé Live avant validation. La migration de sécurité `create_order` / `attach_payment` / `confirm_payment` / `fail_payment` a déjà été appliquée au projet Supabase lié. Ne pas la rejouer manuellement.
