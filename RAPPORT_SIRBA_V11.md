# SIRBA V11 — saisons et chargement visuel

## Changements de cette version
- Les épisodes récupérés depuis Supabase conservent maintenant leur numéro de saison. Les anciennes lignes sans saison restent interprétées comme saison 1.
- Le formulaire créateur permet de choisir la saison lors de l’ajout ou de la modification d’un épisode.
- L’affichage spectateur regroupe les épisodes par saison. Les épisodes déjà présents restent accessibles avec leur numéro global existant.
- L’espace créateur indique la saison de chaque épisode.
- Un écran squelette discret s’affiche pendant le chargement initial des fichiers de l’application. Il disparaît dès que l’interface normale est prête. Les animations sont désactivées si l’appareil demande une réduction des mouvements.
- Les états de chargement déjà présents sur les formulaires de connexion et d’envoi d’épisode sont conservés.
- Le cache du service worker est versionné pour éviter de garder les anciens fichiers.

## Compatibilité et protection des données
- Aucun script SQL n’a été exécuté.
- Aucune table, ligne, politique RLS, fonction Supabase, vidéo, compte ou transaction n’a été modifié pendant la préparation de cette archive.
- Les épisodes déjà enregistrés sans numéro de saison sont affichés en saison 1, conformément à la valeur par défaut de la base.
- Les fichiers de paiement `api/*`, `js/pay.js` et les tests SasPay ont été conservés.
- `database/schema.sql` reste un ancien schéma prototype : NE PAS l’exécuter sur la base Supabase existante.

## Vérifications effectuées
- Syntaxe Node.js de tous les fichiers JavaScript : à valider au moment de l’assemblage.
- Tests SasPay automatisés : 12/12 réussis. Ils sont simulés et ne prouvent pas qu’un paiement réel fonctionne.
- Aucun déploiement de production effectué.

## Configuration paiement encore nécessaire
Le projet Vercel `sirba.` ne possède actuellement aucune variable d’environnement. Les paiements réels resteront désactivés tant que les variables serveur nécessaires ne seront pas configurées de manière sécurisée : `SASPAY_API_KEY`, `SASPAY_WEBHOOK_SECRET`, `APP_URL` et `SUPABASE_SERVICE_ROLE_KEY`. Ne jamais placer la clé `service_role` dans le code navigateur ni la partager dans un chat.

## Déploiement prudent
1. Garder le site actuel en ligne.
2. Déployer cette archive sur un projet Vercel de prévisualisation séparé, pas en remplacement direct de la production.
3. Tester la connexion, l’actualisation, le catalogue, les saisons, l’ajout/modification d’épisode et la lecture vidéo sur Android.
4. Tester les routes de paiement en mode test après configuration sécurisée des secrets.
5. Ne promouvoir en production qu’après validation explicite.
