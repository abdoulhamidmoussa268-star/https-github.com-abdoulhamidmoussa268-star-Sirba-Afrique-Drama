# SIRBA V14 — progression d'envoi et robustesse de lecture

## Base de travail et protection
- Base : copie de l'archive V13 préparée depuis SIRBA V12.
- V12, V13 et le site principal ne sont pas modifiés.
- Aucun déploiement Vercel effectué.
- Aucune migration ni écriture Supabase effectuée.
- Les fonctions de connexion, de paiement, les saisons, séries et épisodes n'ont pas été réécrites.

## Changements V14
1. **Envoi d'épisode** : ajout d'une barre de progression réelle en pourcentage, quantité envoyée / quantité totale et états de préparation, transfert et échec.
2. **Transfert vidéo** : envoi direct avec XMLHttpRequest et suivi `upload.onprogress`, sans charger la vidéo entière en mémoire. Une nouvelle tentative est effectuée après une erreur réseau ou serveur.
3. **Lecture** : URL signée valable une heure au lieu de quinze minutes ; préchargement au démarrage de la lecture ; affichage d'une aide après attente/interruption ; le bouton Réessayer demande une nouvelle URL signée et tente de reprendre à la position précédente.
4. **Cache** : version V14 des scripts et du service worker afin d'éviter de garder les anciens scripts sur le téléphone.

## Vérifications
- Les fichiers JS du site, des API et des tests passent `node --check`.
- Les 16 tests SasPay existants passent (16/16).
- `vercel.json` est valide.
- Lecture seule du bucket Supabase `videos` : privé, limite actuelle 52 428 800 octets (50 Mio). V14 respecte cette limite et ne la modifie pas.

## Limites connues, à ne pas masquer
- Si le réseau coupe pendant un transfert, V14 retente l'envoi complet une fois ; ce n'est pas encore un transfert réellement reprenable au dernier octet (resumable/TUS). L'utilisateur doit garder la page ouverte pendant l'envoi.
- La lecture reste un MP4 unique. V14 améliore le chargement progressif natif et la reprise, mais ne fournit pas encore une qualité adaptative automatique (HLS multi-débits). Il faudrait un service de transcodage et plusieurs renditions pour garantir une lecture fluide sur des réseaux très faibles.
- La limite Supabase actuelle de 50 Mio empêche les fichiers plus lourds. Elle n'a pas été augmentée.
- Aucun essai réel sur Android avec un réseau 2G/3G lent n'a été effectué ici. Ces résultats doivent être validés sur l'URL de prévisualisation avant production.

## Étapes de validation conseillées
1. Déployer uniquement une prévisualisation sur `sirba3` avec les variables d'environnement déjà configurées.
2. Tester l'envoi d'un épisode de 10 à 30 Mo sur téléphone et vérifier les pourcentages jusqu'à 100 %.
3. Tester une coupure réseau pendant l'envoi, puis confirmer que le message d'échec est clair et que le formulaire peut être renvoyé.
4. Lire un épisode en réseau faible, couper/rétablir Internet, puis utiliser Réessayer et vérifier la reprise.
5. Tester connexion, actualisation, lecture, saisons et paiement Sandbox avant toute décision de mise en production.
