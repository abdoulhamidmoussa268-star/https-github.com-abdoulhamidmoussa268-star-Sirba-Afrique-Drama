# SIRBA V15 — archive de préparation

## Base de données attendue
- Projet Supabase : `aldxavtrokbfxwjpdtwx`
- URL : `https://aldxavtrokbfxwjpdtwx.supabase.co`
- L'ancienne base `wdyztopscmeupgpbqght` est interdite dans la configuration d'exécution.
- Le frontend, les API serveur, la politique CSP et les paramètres Vercel doivent tous viser le même projet.

## Projet Vercel cible
- Projet : `sirba5`
- Domaine de prévisualisation/production connu : `https://sirba5.vercel.app`
- Cette archive n'a pas été déployée. Ne pas remplacer les variables d'environnement existantes avant comparaison avec les valeurs de `sirba5`.

## Changements intégrés
1. Conservation du code de transfert vidéo avec progression et amélioration de reprise/lecture présent dans la V14.
2. Reconnexion au projet Supabase V5, avec clé publique associée au même projet et CSP correspondante.
3. Suppression de toute migration automatique d'un jeton d'authentification de l'ancien projet. Le stockage de session V4 reste propre au projet actuel.
4. Webhook SasPay : réponses GET et HEAD de disponibilité sans effet sur les paiements; POST garde la vérification de signature et les contrôles stricts de montants du candidat V4.
5. Interface d’administration : part créateur affichée en 50/50 et verrouillée à cette valeur dans cette version.
6. Ajustements responsive desktop pour l'administration et les tableaux, sans changer la disposition mobile.
7. Tests SasPay étendus avec vérification de la sonde GET.

## Important : partage 50/50
La base connectée contient actuellement `creator_share_percent = 49` et une contrainte SQL qui impose 49. Le script `database/migrations/20261206_sirba_v15_creator_share_50_50.sql` met à jour la contrainte SQL et la fonction `confirm_payment` (qui utilisait encore 49 % en dur) pour les futurs paiements. **Il n'a pas été exécuté**. Les revenus historiques ne sont pas recalculés.

## Limite importante sur les données
La base nouvelle inspectée contient actuellement 1 série et 1 épisode, 3 comptes Auth et 4 objets Storage. Le rapport de migration antérieur mentionnait un catalogue beaucoup plus important dans l'ancienne base. Cette archive ne copie aucune donnée entre les bases. Vérifier le transfert du catalogue et des vidéos avant de basculer les utilisateurs.

## Contrôles à faire avant déploiement
- Vérifier les variables Vercel `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_URL`, `SASPAY_ENV`, `SASPAY_API_KEY`, `SASPAY_WEBHOOK_SECRET`. Ne jamais mettre la clé service-role dans le navigateur.
- Ne pas passer SasPay en LIVE et ne pas activer le checkout avant test sandbox et validation du webhook.
- Tester inscription email, connexion, actualisation, saisons/épisodes, envoi vidéo, lecture, paiements sandbox, espace créateur et administration sur Android et ordinateur.
- La sonde GET/HEAD du webhook confirme uniquement la disponibilité de la route; elle ne valide pas un paiement. Les paiements ne sont confirmés qu'après vérification serveur-à-serveur et signature du webhook.

Aucun déploiement Vercel et aucune écriture Supabase n'ont été effectués pendant la préparation de cette archive.
