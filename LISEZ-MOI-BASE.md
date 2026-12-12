# Base Supabase SIRBA — avertissement important

La base Supabase actuellement utilisée par SIRBA contient déjà des comptes, des séries, des épisodes, des tables, des fonctions et des règles RLS. Le fichier `database/schema.sql` présent dans cette archive est un ancien schéma de prototype et ne représente pas l’état réel de la base.

**Ne collez pas et n’exécutez pas ce fichier complet dans Supabase.** Cela peut créer des conflits ou provoquer une incohérence avec les données existantes.

Les changements de base doivent être préparés comme des migrations ciblées, vérifiés sur une base de test, puis appliqués sans supprimer les données existantes.
