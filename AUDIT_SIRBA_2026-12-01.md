# Audit SIRBA — 1 décembre 2026

## Résumé
Le projet Supabase est actif et les données de base sont présentes. Le problème principal observé est un décalage entre le code corrigé dans l'archive et le code réellement servi par le déploiement Vercel de test : la version en ligne charge encore un ancien `js/server.js`.

## Constats vérifiés

1. **Déploiement Vercel de test ancien**
   - Le déploiement actuel est `READY`, mais les fichiers servis ont une date de dernière modification du 30 novembre à 16:28 UTC.
   - Le `js/server.js` réellement servi utilise `detectSessionInUrl:false` et n'a pas la migration vers une clé de stockage de session stable.
   - L'archive corrigée créée plus tard contient `detectSessionInUrl:true` et la migration de l'ancienne clé Supabase vers `sirba-auth-v1`.
   - Conclusion : le correctif de session n'était pas présent dans le déploiement consulté.

2. **État Supabase**
   - Projet : `ACTIVE_HEALTHY`.
   - 3 comptes Auth, 3 profils associés, 0 profil manquant.
   - Les 3 adresses enregistrées sont confirmées.
   - Les tables et buckets nécessaires au catalogue et aux médias sont présents ; le bucket `videos` est privé.
   - Aucune modification de base de données n'a été faite.

3. **Schéma SQL dans les archives**
   - `database/schema.sql` est un ancien schéma prototype incomplet par rapport à la base Supabase actuelle.
   - Il ne doit pas être exécuté sur la base existante.
   - Un avertissement explicite a été ajouté dans le SQL et dans `LISEZ-MOI-BASE.md`.

4. **Fonctions d'interface qui donnaient une fausse impression de réussite**
   - La suppression de compte modifiait uniquement l'état local du navigateur : le bouton a été retiré.
   - Le formulaire de mise en avant manuelle appelait une fonction sans sauvegarde réelle : il a été retiré et l'interface indique que l'ordre est automatique.
   - Le tableau des ventes administrateur lisait des données locales : il est maintenant alimenté à partir des commandes réellement payées récupérées depuis Supabase.
   - Les erreurs des formulaires et des actions asynchrones sont maintenant affichées à l'utilisateur.
   - Le choix « économie de données » désactive maintenant le préchargement vidéo ; il ne prétend pas changer la résolution vidéo.

5. **Netlify / Vercel**
   - `netlify.toml` a été retiré de cette archive et la documentation indique Vercel uniquement.
   - Cela ne supprime pas le site de test hébergé dans le compte Netlify : aucun accès Netlify n'est disponible dans cette session.
   - Le projet Vercel consulté est un projet de staging, avec protection SSO activée pour les domaines de preview.

6. **Configuration Vercel de test**
   - Aucune variable d'environnement n'est configurée sur ce projet de test.
   - Les routes API de paiement ne peuvent donc pas être considérées comme opérationnelles sur ce preview. Les paiements ont volontairement été laissés intacts et non modifiés.

7. **Contrôle de sécurité Supabase**
   - Aucun problème critique n'a été remonté par le contrôle Supabase exécuté.
   - Des avertissements de performance/RLS et de fonctions `SECURITY DEFINER` sont présents. Les permissions ont été vérifiées : les fonctions de paiement sensibles sont réservées à `service_role`, et les fonctions d'administration contrôlent le rôle administrateur. Aucune politique ni fonction n'a été modifiée.

## Corrections apportées à cette archive

- SDK Supabase épinglé à une version précise pour éviter les changements silencieux de CDN.
- Restauration de session activée dans l'URL et migration non destructive de l'ancienne clé locale.
- Vérification explicite que le SDK est chargé avant de tenter une connexion.
- Le mot de passe peut être plus court lors d'une connexion à un ancien compte ; la règle des 8 caractères reste appliquée à la création d'un compte.
- Cache navigateur/service worker versionné pour éviter de servir les anciens scripts.
- En-têtes anti-cache ajoutés aux fichiers de l'application.
- Ventes administrateur reliées aux commandes payées réelles.
- Suppression des actions locales trompeuses mentionnées ci-dessus.
- Configuration et documentation Netlify retirées de l'archive.

## Tests exécutés

- Vérification syntaxique Node.js de tous les fichiers JavaScript : réussite.
- Validation JSON de `vercel.json` : réussite.
- Tests automatisés : 12/12 réussis.

## Hors périmètre volontaire

- Aucun changement sur le site public `sirba-one.vercel.app`.
- Aucun changement de données, de tables, de politiques ou de fonctions Supabase.
- Aucun changement des paiements ou des clés de paiement.
- Le site Netlify distant n'a pas été supprimé ; seul son fichier de configuration a été retiré de l'archive.

## Étape restante

Déployer cette archive sur le projet Vercel de test, puis effectuer les essais réels sur Android : connexion, actualisation, déconnexion/reconnexion, profil, catalogue, lecture vidéo, demande créateur et fonctions administrateur selon les droits du compte. Un test de connexion réel nécessite les identifiants du compte de test, qui ne doivent pas être partagés dans le chat.
