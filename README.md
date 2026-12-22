# Relio

Trouve à qui écrire dans une entreprise (recruteurs, RH, décideurs) : email, profil LinkedIn et téléphone quand ils existent, puis vérification de l'adresse.

Cinq sources, combinées et dédoublonnées :

| Source | Coût | Ce qu'elle apporte |
|---|---|---|
| Site de l'entreprise | gratuit | emails et téléphones publiés, page carrières, LinkedIn, directeur de publication, SIREN |
| Annuaire des Entreprises (data.gouv.fr) | gratuit, sans clé | nom légal, SIREN, adresse, effectif, dirigeants (entreprises françaises) |
| Hunter.io | crédits | emails nominatifs vérifiés, format des emails, LinkedIn, téléphone |
| Snov.io | crédits | profils RH avec LinkedIn, adresses génériques, standard |
| Recherche IA (Exa et Tavily cherchent, Groq lit les résultats) | gratuit, avec quotas | personnes trouvées sur LinkedIn public, offres d'emploi, presse, avec la source |

Sans aucune clé API, le site fonctionne déjà avec les deux sources gratuites.

## Variables d'environnement

Dans `.env.local` (jamais commité) ou dans les variables du projet Vercel :

```
HUNTER_API_KEY=
SNOV_CLIENT_ID=
SNOV_CLIENT_SECRET=
GROQ_API_KEY=
EXA_API_KEY=
TAVILY_API_KEY=
GEMINI_API_KEY=
SITE_ACCESS_CODE=
AUTH_SECRET=
# optionnel : contacts par appel Hunter (10 sur le plan gratuit, jusqu'à 100 en payant)
HUNTER_LIMIT=10
```

- `SITE_ACCESS_CODE` : la clé d'accès demandée sur `/login`. Prends au moins 20 caractères aléatoires. **La changer déconnecte immédiatement tout le monde.**
- `AUTH_SECRET` : signe les sessions. Génère-le avec `openssl rand -hex 32`. Ne le publie jamais.
- Hunter, Snov, Gemini et Groq sont optionnels. Plus il y en a, plus la recherche trouve.
- `GROQ_API_KEY` active la case « Recherche IA sur le web ». Groq lit les résultats de recherche et en tire les personnes. Gratuit : 200 000 jetons par jour et par modèle ; quand un modèle est épuisé, le suivant prend le relais (gpt-oss-120b, gpt-oss-20b, qwen). Clé : https://console.groq.com/keys.
- `EXA_API_KEY` et `TAVILY_API_KEY` : les moteurs de recherche gratuits qui alimentent l'IA (environ 2 500 recherches par mois chez Exa, 1 000 chez Tavily ; une recherche d'entreprise en lance 5 par moteur). Clés : https://dashboard.exa.ai/api-keys et https://app.tavily.com. Chaque personne retenue est vérifiée : sa page doit faire partie des résultats et contenir son nom ; un email ou un téléphone n'est gardé que s'il figure dans une page.
- Sans Exa ni Tavily, Groq cherche lui-même sur le web, mais une seule recherche vide presque son quota du jour.
- `GEMINI_API_KEY` (secours) : Gemini avec la recherche Google. Attention : sur les comptes récents, la recherche Google de Gemini n'est pas gratuite (réponse 429 tant que la facturation n'est pas activée sur aistudio.google.com).
- `GEMINI_MODEL` / `GROQ_MODEL` (optionnels) changent le modèle si celui par défaut est retiré.

Clé Snov : https://app.snov.io → Settings → API (User ID + Secret).

## Ce que fait une recherche « Une entreprise »

1. Nom → site de l'entreprise (gratuit chez Hunter).
2. Hunter, service choisi (RH par défaut).
3. Si rien n'est trouvé, ou en recherche approfondie : Hunter tous services (décideurs, adresses génériques).
4. Fiche entreprise Hunter : standard, page LinkedIn, taille (~0,2 crédit).
5. En parallèle : lecture du site (8 pages max, robots.txt respecté) et annuaire officiel (par le SIREN des mentions légales, sinon par le nom ; aucun résultat si le nom est ambigu).
6. Snov si Hunter manque, échoue, trouve moins de 3 recruteurs, ou en recherche approfondie : profils LinkedIn des RH, adresses génériques, standard.

Si la case IA est cochée, la recherche IA démarre ensuite, sur le pays choisi (France par défaut, les personnes clairement basées ailleurs sont écartées) et ses résultats s’ajoutent à l’écran (20 s à 1 min).

Les contacts sont classés (recruteur → RH → décideur → autre). Le format des emails vient de Hunter, sinon il est déduit des emails trouvés, sinon c'est le plus courant (`prenom.nom@`). Les emails ainsi fabriqués sont marqués « deviné » : vérifie-les avant d'écrire. Chaque contact indique sa source, avec un lien vers la page d'origine.

Sur chaque contact : copier, écrire, vérifier (~0,5 crédit), « Trouver l'email » d'un profil Snov (1 crédit si trouvé), « LinkedIn / tél. » (~0,2 crédit). Les résultats s'exportent en CSV.

Une même recherche est gardée 6 h en mémoire (aucun crédit utilisé, rien n'est écrit sur disque).

## API (toutes protégées par la session)

- `GET /api/search?q=capgemini.com&department=hr&deep=1` : contacts d'une entreprise. `department` : `hr`, `all`, `executive`, `management`, `it`, `sales`, `marketing`, `communication`, `finance`, `operations`, `support`.
- `GET /api/email-finder?first_name=Marie&last_name=Martin&company=capgemini.com` : email d'une personne.
- `GET /api/email-finder?linkedin=https://www.linkedin.com/in/marie-martin` : email à partir d'un profil LinkedIn.
- `GET /api/email-verifier?email=marie.martin@capgemini.com` : vérifie l'adresse.
- `GET /api/enrich?email=…` : LinkedIn, téléphone et poste d'un email connu.
- `GET /api/prospect-email?hash=…` : email d'un profil Snov.
- `GET /api/ai-search?company=Acme&domain=acme.fr&department=hr&country=FR` : recherche IA sur le web. `country` : FR par défaut (BE, CH, LU, CA, MA, TN, SN, CI, CM, GB, DE, ES, IT, NL, US, ou WORLD pour le monde entier).
- `GET /api/account` : crédits Hunter restants.

## Lancer

```
npm install
npm run dev
```

Ouvre http://localhost:3001.

Contrôles : `npm run typecheck`, `npm run lint`, `npm run build`.

## Limites connues

- Le limiteur de requêtes est en mémoire : sur Vercel, chaque instance a son compteur. Pour une limite stricte, brancher Upstash Redis (`@upstash/ratelimit`) ou les règles de pare-feu Vercel.
- Les données viennent de bases tierces : téléphones et LinkedIn ne sont pas toujours disponibles.
- Données personnelles : n'utilise ces contacts que pour des candidatures, et respecte les demandes de non-contact (Hunter les bloque déjà).
