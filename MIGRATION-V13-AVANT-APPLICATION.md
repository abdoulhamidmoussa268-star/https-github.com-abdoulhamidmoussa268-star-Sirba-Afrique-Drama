# Migration SIRBA V13 — note de prudence

Cette migration SQL est un **brouillon destiné au projet de test `sirba3`**. Elle n'a pas été exécutée sur Supabase.

Elle ajoute des champs de coordonnées et de frais aux demandes de retrait, sérialise les demandes concurrentes par créateur, ajoute une contrainte d'unicité de commission par commande, attribue la part de 49 % au créateur référent actif sur les paiements confirmés non-test et met à jour le paramètre de partage à 49 %.

Avant application :
1. Faire un backup Supabase.
2. Vérifier les privilèges actuels de `confirm_payment` et les appels webhook en environnement Sandbox.
3. Vérifier qu'aucune ligne existante de `creator_earnings` ne duplique un `order_id`.
4. Appliquer uniquement sur le projet de test, puis tester une commande Sandbox avec et sans référent.
5. Tester demande de retrait, double demande concurrente, validation, refus, frais et solde recalculé.
6. Ne promouvoir en production qu'après validation explicite.

Ne pas exécuter `database/schema.sql` : il s'agit du schéma historique de prototype.
