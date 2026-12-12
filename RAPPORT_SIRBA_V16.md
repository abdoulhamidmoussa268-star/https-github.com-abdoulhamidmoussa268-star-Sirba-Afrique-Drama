# SIRBA V16 – correction 49/51 et SEO de base

## Répartition officielle
- Créateur : 49 % du montant net encaissé, selon les règles de calcul applicables.
- Plateforme SIRBA : 51 %.
- Le partage 50/50 de la V15 a été annulé dans les fichiers d’exécution.
- La migration SQL fournie est un rappel de configuration 49/51 uniquement. Elle ne remplace pas la fonction RPC `confirm_payment` et ne doit pas être appliquée sans vérifier la fonction réellement installée.

## SEO ajouté
- Titre et description français.
- Balises Open Graph et Twitter pour les aperçus de partage.
- URL canonique sur https://sirba5.vercel.app/.
- `robots.txt` et sitemap de la page d’accueil.

## Limites SEO restantes
- L’application est une SPA avec navigation par fragments (`#/...`). Les pages individuelles de séries/épisodes ne sont pas encore des pages HTML dédiées, ce qui limite fortement leur indexation.
- Le sitemap ne référence donc que l’accueil.
- Les vidéos derrière abonnement/connexion nécessitent des pages de lecture publiques indexables, des données structurées VideoObject/paywall, des miniatures stables et un sitemap vidéo adapté.
- Aucun référencement en première position ne peut être garanti.

## Avant mise en ligne publique
- Vérifier les secrets Vercel (clé service Supabase, clé SasPay et secret webhook) sans les exposer.
- Le projet Vercel `sirba5` est actuellement protégé par Vercel Authentication (SSO) sur les domaines Vercel : il n’est pas prêt à être public pour les visiteurs anonymes.
- Vérifier la migration des données : la base cible observée ne contient qu’une série et un épisode.
- Tester authentification, actualisation, paiement sandbox, webhook et upload sur un déploiement de prévisualisation avant promotion en production.
