# SIRBA V4 — paquet candidat pour connexion

- Base cible : `aldxavtrokbfxwjpdtwx` (Supabase V4).
- Les séries, épisodes, comptes et fichiers historiques de V3 ne sont PAS importés.
- Les nouveaux comptes sont créés dans Supabase Auth V4 et le trigger crée leur profil avec le rôle `viewer`.
- Les séries, saisons/épisodes, titres et vidéos nouvellement publiés sont enregistrés dans V4. Les vidéos vont dans le bucket privé `videos`.
- L’administrateur principal doit d’abord créer son compte normal. Ensuite, le script `database/ADMIN_INITIAL_SETUP.sql` attribue le rôle admin à l’adresse exacte, puis il faut activer MFA pour obtenir le niveau AAL2 requis par le tableau d’administration.

## Vérifications effectuées sur l’archive source
- 12 tests de préparation V4 réussis.
- Tous les fichiers JavaScript passent `node --check`.
- `vercel.json` est un JSON valide.
- L’archive source comprend les fonctions Auth, la persistance de session, la création de séries et l’upload vidéo avec progression.

## À faire avant le déploiement
1. Configurer sur le projet Vercel `sirba_4` les variables de production `SUPABASE_URL` (URL V4), `SUPABASE_SERVICE_ROLE_KEY` (clé secrète V4, côté serveur uniquement), `SUPABASE_ANON_KEY` (clé publique V4) et `APP_URL` (URL publique du projet).
2. Vérifier les variables SasPay séparément au moment de la configuration des paiements.
3. Déployer d’abord en Preview et tester création de compte, confirmation e-mail, connexion après actualisation, création de série/saison/épisode, upload et lecture vidéo, puis accès admin avec MFA.
4. Ne basculer le domaine public qu’après réussite des tests.

Aucune donnée de V3 n’est nécessaire pour ce lancement V4 vierge. V3 reste inchangée.
