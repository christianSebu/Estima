# Estima

Service d'estimation immobilière pour la France, à héberger soi-même : on
envoie une adresse et les caractéristiques d'un logement, Estima renvoie une
valeur, un prix au m² et un indice de confiance, calculés à partir des ventes
réelles des alentours (DVF, données publiques de la DGFiP).

**Sans base de données** : les ventes sont lues à la demande dans les fichiers
publiés par data.gouv, puis mises en cache. Installer Estima revient à le
déployer avec une clé d'API.

Utilisé par [Patrimo](https://github.com/christianSebu/patrimo) (suivi de
patrimoine) ; n'importe quel outil capable d'envoyer une requête HTTP peut
l'appeler.

## Comment ça marche

1. **Géocodage** de l'adresse (Base Adresse Nationale).
2. **Ventes comparables** : appartements ou maisons de surface proche (±20 %),
   vendus avant aujourd'hui, cherchés dans un rayon qui s'élargit par paliers
   (300 m, 600 m, 1 km… jusqu'à 20 km) et sur une fenêtre de 12 à 36 mois, jusqu'à
   20 ventes. Les ventes sont lues dans les fichiers geo-dvf par commune
   (`files.data.gouv.fr/geo-dvf`), nettoyées (ventes multiples, locaux
   commerciaux, prix symboliques écartés).
3. **Prix de référence** : médiane pondérée par l'ancienneté, la distance, la
   même section cadastrale et le nombre de pièces ; confiance tirée de la
   dispersion des prix.
4. **Ajustements** : étage élevé avec ou sans ascenseur ; extérieur et parking
   pour les appartements (pour une maison, le prix DVF les inclut déjà) ; bien à
   rénover : décote ; bien neuf : confiance réduite. Le DPE est accepté mais pas
   encore appliqué (effet non mesurable sur DVF).

**Précision mesurée** (backtest sur 3 × 2 000 ventes d'Île-de-France de 2025,
chaque vente estimée sans se connaître elle-même) : écart médian de **12,5 %**
entre l'estimation et le prix réel. Détail et historique des réglages :
[docs/backtest.md](./docs/backtest.md).

À la campagne, où les ventes sont rares, la précision est nettement plus faible : écart médian d'environ **30 %** mesuré en Lozère.

**Limites** :
- France seulement, appartements et maisons.
- DVF ne couvre pas l'Alsace, la Moselle ni Mayotte (livre foncier) : pas
  d'estimation possible.
- Les données sont publiées deux fois par an, avec environ six mois de retard.
- Une estimation statistique, pas une expertise : à manier comme un ordre de
  grandeur, l'indice de confiance l'indique.

## API

Une seule route.

```http
POST /api/valuations
Authorization: Bearer <API_TOKEN>
Content-Type: application/json

{
  "address": "1 place de l'Hôtel de Ville 75004 Paris",
  "propertyType": "APPARTEMENT",   // ou "MAISON"
  "surface": 45,                   // m²
  "rooms": 2,                      // pièces principales
  "floor": 3,                      // facultatif, 0 = rez-de-chaussée
  "hasElevator": true,             // facultatif
  "hasOutdoor": false,             // facultatif (balcon, terrasse, jardin)
  "hasParking": false,             // facultatif
  "condition": "BON_ETAT",         // facultatif : NEUF | BON_ETAT | A_RENOVER
  "dpeClass": "D",                 // facultatif : A à G
  "sourceApp": "mon-outil"         // nom de l'application appelante
}
```

Réponse (201) :

```json
{
  "property": { "address": "1 Place de l'Hôtel de Ville 75004 Paris", "inseeCode": "75104", "latitude": 48.8566, "longitude": 2.3522, "...": "caractéristiques envoyées" },
  "valuation": {
    "estimatedValue": 450000,
    "pricePerSqm": 10000,
    "confidenceScore": 0.72,
    "comparablesUsed": 24,
    "methodology": "v5",
    "computedAt": "2026-12-08T10:00:00.000Z"
  }
}
```

Erreurs : 401 (jeton absent ou faux), 400 (champs invalides), 422 (adresse
introuvable, ou pas assez de ventes dans le secteur), 503 (data.gouv
indisponible, réessayer plus tard). Rien n'est enregistré : l'application
appelante garde son historique.

## Installation

### Sur Vercel (le plus simple)

1. Forker ou cloner ce dépôt, l'importer dans Vercel.
2. Ajouter une seule variable d'environnement, `API_TOKEN`, un secret au
   choix : `openssl rand -hex 32` (ou sous Windows
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
3. Déployer. Le plan gratuit suffit.

Tester :

```bash
curl -X POST https://<votre-estima>.vercel.app/api/valuations \
  -H "Authorization: Bearer <API_TOKEN>" -H "Content-Type: application/json" \
  -d '{"address":"1 place de l'\''Hôtel de Ville 75004 Paris","propertyType":"APPARTEMENT","surface":45,"rooms":2,"sourceApp":"test"}'
```

Brancher Patrimo : `ESTIMA_API_URL=https://<votre-estima>.vercel.app` et
`ESTIMA_API_TOKEN=<API_TOKEN>`.

### En local

```bash
npm install
cp .env.example .env   # puis renseigner API_TOKEN
npm run dev            # http://localhost:3000
```

La première estimation d'un secteur prend quelques secondes (téléchargement des
ventes des communes voisines), les suivantes sont rapides.

## Développement

```bash
npm test                 # tests unitaires
npm run lint
npm run build
npm run backtest -- --limit 1000          # mesure de précision (télécharge l'Île-de-France dans .dvf-cache/)
npm run import:indices   # indices Notaires-INSEE (trimestriel), puis commit
npm run import:communes  # liste des communes (une fois par an), puis commit
```

## Licence

[MIT](./LICENSE).
