# Mise en service des paiements SasPay — SIRBA V15

## Sécurité préalable
- Le mode par défaut est `sandbox` : si `SASPAY_ENV` est absent, les appels vont vers `https://sandbox-api.saspay.me/api/v1`.
- Le mode `production` n'est utilisé que si `SASPAY_ENV=production` est explicitement défini. Il appelle `https://api.saspay.me/api/v1`.
- Une clé `sk_test_…` est acceptée uniquement en Sandbox ; une clé `sk_live_…` uniquement en Production. En cas de décalage, l'API bloque le paiement avant de créer la commande.
- Ne jamais utiliser l'hôte de production pour tester, même avec une clé `sk_test_…`.
- Le checkout hébergé reste désactivé tant que `SASPAY_ENABLE_CHECKOUT=1` n'a pas été décidé après validation.

## 1. Variables Vercel — environnement Sandbox uniquement au départ
Dans Vercel > projet `sirbadramaafrique` > Settings > Environment Variables :

| Nom | Valeur | Secret |
|---|---|---|
| `SASPAY_ENV` | `sandbox` | non |
| `SASPAY_API_KEY` | clé Sandbox `sk_test_…` | oui |
| `SASPAY_WEBHOOK_SECRET` | secret du webhook Sandbox | oui |
| `APP_URL` | `https://sirbadramaafrique.vercel.app` | non |
| `SUPABASE_URL` | `https://aldxavtrokbfxwjpdtwx.supabase.co` | non |
| `SUPABASE_ANON_KEY` | clé anon/publicable du projet V4 | non |
| `SUPABASE_SERVICE_ROLE_KEY` | clé service_role du projet Supabase | OUI, serveur uniquement |
| `SASPAY_FEE_MODE` | `DEDUCTED` (défaut) | non |
| `SASPAY_ENABLE_CHECKOUT` | `0` (défaut) | non |

Ne jamais coller les clés secrètes dans le chat, dans le navigateur ou dans un fichier public. Ajouter `SUPABASE_SERVICE_ROLE_KEY`, `SASPAY_API_KEY` et `SASPAY_WEBHOOK_SECRET` directement dans Vercel, en type Sensitive. La clé anon est publique et ne remplace jamais la clé service_role.

## 2. Webhook Sandbox
Créer un webhook dans l'espace SasPay Sandbox :
- URL : `https://sirbadramaafrique.vercel.app/api/saspay-webhook`
- Événements : `transaction.success`, `transaction.failed`, `transaction.cancelled`
- Enregistrer le secret affiché par SasPay dans `SASPAY_WEBHOOK_SECRET`.

La signature est vérifiée sur le corps HTTP brut avec HMAC-SHA256, timestamp de cinq minutes maximum et comparaison en temps constant. Le webhook ne donne jamais directement l'accès Premium : le serveur interroge d'abord l'API SasPay.

## 3. Contrôle avant test
- Redéployer après ajout/modification des variables.
- Vérifier dans Administration > Config paiements que l'environnement affiché est Sandbox, que la clé correspond et que les variables sont configurées.
- Tester uniquement avec les numéros de test et les scénarios fournis par la documentation SasPay Sandbox.
- Vérifier succès, échec, attente, montant, devise, frais, webhook rejoué et absence de double activation.
- Un paiement `SUCCESS` ne sera livré que si la devise, le montant demandé et le montant net sont présents et cohérents.

## 4. Passage en Production (à faire plus tard, après validation)
1. Obtenir les identifiants Live depuis SasPay.
2. Créer un webhook distinct en Production et obtenir son propre secret.
3. Définir `SASPAY_ENV=production`.
4. Remplacer la clé par `sk_live_…` et le secret par le secret du webhook Live.
5. Redéployer puis vérifier le tableau de bord avant d'autoriser les paiements réels.
6. Faire un premier paiement réel contrôlé uniquement lorsque l'administrateur donne son accord.

## 5. Données et grand livre
- La confirmation reste idempotente dans `confirm_payment`.
- Le grand livre utilise le montant net retourné par SasPay, pas seulement le montant demandé.
- Règle fixe : 49 % au créateur référent sur chaque paiement net attribué, 51 % à SIRBA. Un abonnement direct sans parrain créateur revient à 100 % à SIRBA. Aucun ancien solde n’est recalculé automatiquement.
- Le tableau de bord des créateurs référents utilise la commission fixe de 49 %.
