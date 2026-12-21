# Recherche d'emails

Snov.io en premier, Hunter.io en secours.

## Clés API

Dans `.env.local` (ne pas committer) :

```
SNOV_CLIENT_ID=
SNOV_CLIENT_SECRET=
HUNTER_API_KEY=
SITE_ACCESS_CODE=
```

`SITE_ACCESS_CODE` est la clé d’accès de la page de connexion. Pour la changer en local, modifie `.env.local`. Sur Vercel, change la variable d’environnement `SITE_ACCESS_CODE`.

`AUTH_SECRET` sert à signer la session. Ne le publie jamais.

Ne committe jamais `.env.local`.

## API

- `GET /api/recruiters?q=capgemini.com` — emails et numéros des recruteurs / RH
- `GET /api/search?q=capgemini.com&department=hr` — recherche d’emails, Snov en secours
- `GET /api/email-finder?first_name=Marie&last_name=Martin&domain=capgemini.com` — email d’une personne
- `GET /api/email-verifier?email=marie.martin@capgemini.com` — vérifie si l’email est utilisable
- `GET /api/account` — crédits restants, sans exposer les clés

Compte Snov gratuit : https://app.snov.io → Paramètres → **API** (User ID + Secret).

## Lancer

```
npm install
npm run dev
```

Ouvre http://localhost:3001 (aussi `/test` et `/prospection`).
