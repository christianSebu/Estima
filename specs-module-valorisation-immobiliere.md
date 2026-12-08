# Spec technique — Estima (Module de Valorisation Immobilière)

## État au 14/09/2026 (note historique V1)

> **Note :** ce document décrit l'architecture initiale V1 (avec base PostgreSQL/Prisma). Depuis, Estima a évolué vers un fonctionnement **sans base de données** (lecture à la demande des fichiers `geo-dvf` de data.gouv) : voir le [README](./README.md).

**V1 livrée** (repo github.com/christianSebu/Estima). Les 8 départements d'Île-de-France étaient ingérés (352 408 transactions DVF, 2023-2025). Intégré notamment à Patrimo.

**Écarts par rapport au plan initial :**
- **§2/§4.1 — pas de section cadastrale via BAN.** L'API BAN ne fournit pas de section cadastrale exploitable au géocodage. La section stockée en base est en fait extraite de `id_parcelle` dans les données DVF elles-mêmes (positions 8-10 du code parcelle), et n'est de toute façon utilisée nulle part dans l'algo de comparables.
- **§4 point 2 — élargissement par rayon plutôt que "commune limitrophe".** `geo.api.gouv.fr` n'expose plus de champ d'adjacence administrative entre communes (retiré de l'API). Remplacé par un élargissement géographique par rayon croissant (3 → 20 km, distance haversine sur les lat/lon déjà en cache) quand une commune a moins de 5 comparables — fonctionne aussi bien en zone dense qu'en zone rurale, contrairement à une liste de communes limitrophes figée.
- **§4 point 4 — DPE non implémenté en V1** (conforme à §7 qui l'excluait déjà explicitement, mais le tableau de coefficients du point 4 pouvait laisser penser le contraire). L'ajustement "extérieur" est une **valeur fixe (+5 %)**, non modulée par la surface extérieure comme suggéré — le schéma `Property` ne capture qu'un booléen `hasOutdoor`, pas de surface dédiée. Le seuil "étage élevé" est fixé arbitrairement au **4ᵉ étage** (non précisé par la spec). Tous les coefficients = milieu des fourchettes indiquées ; calibrage en cours (voir plus bas).
- **§4 point 5 — score de confiance** implémenté via un **coefficient de variation normalisé** (dispersion relative, plafonné à 0.5) plutôt qu'un écart-type brut, pour rester comparable d'un marché à l'autre.
- **§6 — pipeline d'ingestion basé sur geo-dvf (Etalab)**, pas le fichier brut DGFiP. `geo-dvf` est déjà géocodé (lat/lon par transaction), ce qui évite de geocoder ~350k transactions une par une via l'API BAN. Contrepartie : c'est une version dérivée/communautaire du DVF officiel, pas le fichier brut de la DGFiP.
- **§9 point 2 — calibrage en cours, incrémental.** Calibré au fil de l'eau sur des ventes DVF de référence avec caractéristiques complètes.

**Backlog restant :** #12 (calibrage) ; #16-20 (V2).

## 0. Contexte et objectif

Service indépendant qui estime la valeur vénale d'un bien immobilier à partir de son adresse et de ses caractéristiques. Consommé en HTTP par **Patrimo** (agrégateur patrimonial) et réutilisable pour toute autre application cliente.

**Pourquoi un microservice et pas un package partagé :**
- Patrimo a besoin d'**historiser** les valorisations dans le temps (suivi patrimonial) → le service doit avoir son propre état (base de données), pas juste une fonction pure.
- L'ingestion DVF est lourde (fichiers volumineux, géocodage) → à faire une seule fois côté service, pas dupliquée dans chaque appli consommatrice.
- Les applis clientes restent découplées de la logique de valorisation ; on peut la faire évoluer sans les redéployer.

## 1. Architecture générale

```
┌─────────────┐     ┌─────────────┐
│   Client A  │     │   Patrimo   │
└──────┬──────┘     └──────┬──────┘
       │  HTTP (token API)  │
       └─────────┬──────────┘
                  ▼
       ┌───────────────────────┐
       │        Estima         │
       │  (Next.js API routes) │
       ├───────────────────────┤
       │  Postgres (Neon)      │
       │  - cache DVF          │
       │  - historique des     │
       │    valorisations      │
       └───────────────────────┘
              │           │
              ▼           ▼
      ┌───────────┐  ┌──────────┐
      │  API BAN  │  │ DVF/DGFiP│
      │(géocodage)│  │(data.gouv)│
      └───────────┘  └──────────┘
```

**Stack (V1)** : Next.js + TypeScript, PostgreSQL via Neon, Prisma ORM, déploiement Vercel. Authentification inter-services par simple token API en header (pas d'OAuth à ce stade — usage simple, faible volume).

## 2. Sources de données

| Source | Usage | Fréquence de mise à jour |
|---|---|---|
| **API Adresse (BAN)** — adresse.data.gouv.fr | Géocodage de l'adresse en entrée (lat/lon + code INSEE + section cadastrale) | Appel à la volée, gratuit, pas de clé requise |
| **DVF** (Demandes de Valeurs Foncières) — data.gouv.fr / cadastre.data.gouv.fr | Transactions immobilières réelles (prix, surface, type, date) pour construire les comparables | Publié 2x/an par la DGFiP ; à ingérer et mettre en cache localement |
| **DPE ADEME** (base des diagnostics de performance énergétique) | Facteur d'ajustement de la valorisation (classe énergétique) | Mise à jour continue, API publique gratuite |

DVF ne couvre pas l'Alsace-Moselle ni Mayotte (livre foncier) — limite connue à documenter.

## 3. Modèle de données (Prisma)

```prisma
model Property {
  id            String   @id @default(cuid())
  address       String
  postalCode    String
  city          String
  inseeCode     String
  latitude      Float
  longitude     Float
  propertyType  PropertyType   // APPARTEMENT, MAISON
  surface       Float          // m² habitable
  rooms         Int
  floor         Int?
  hasElevator   Boolean?
  hasOutdoor    Boolean?       // balcon/terrasse/jardin
  hasParking    Boolean?
  condition     PropertyCondition? // NEUF, BON_ETAT, A_RENOVER
  dpeClass      String?        // A-G
  sourceApp     String         // ex. "patrimo"
  externalRef   String?        // id du bien dans l'appli source
  createdAt     DateTime @default(now())
  valuations    Valuation[]
}

model Valuation {
  id              String   @id @default(cuid())
  propertyId      String
  property        Property @relation(fields: [propertyId], references: [id])
  estimatedValue  Float
  pricePerSqm     Float
  confidenceScore Float    // 0-1, basé sur nb de comparables et dispersion
  comparablesUsed Int
  methodology     String   // version de l'algo, pour traçabilité
  computedAt      DateTime @default(now())
}

model DvfTransactionCache {
  id            String   @id @default(cuid())
  inseeCode     String
  section       String?
  propertyType  PropertyType
  surface       Float
  price         Float
  pricePerSqm   Float
  transactionDate DateTime
  latitude      Float
  longitude     Float

  @@index([inseeCode, propertyType])
}

enum PropertyType {
  APPARTEMENT
  MAISON
}

enum PropertyCondition {
  NEUF
  BON_ETAT
  A_RENOVER
}
```

## 4. Algorithme de valorisation (V1)

1. **Géocodage** — Appel API BAN avec l'adresse texte → lat/lon + code INSEE + code section cadastrale.
2. **Sélection des comparables** — Requête sur `DvfTransactionCache` filtrée par :
   - même code INSEE (élargir à la commune limitrophe si < 5 comparables)
   - même `propertyType`
   - surface dans une fourchette de ±20 % de la surface du bien
   - transaction dans les 24 derniers mois (pondération dégressive au-delà de 12 mois)
3. **Calcul du prix/m² de référence** — Médiane pondérée des comparables, poids = f(proximité géographique, récence de la transaction).
4. **Ajustements** — Coefficients multiplicatifs appliqués au prix/m² de référence :

   | Facteur | Ajustement |
   |---|---|
   | Étage élevé sans ascenseur | −3 à −5 % |
   | Étage élevé avec ascenseur | +2 % |
   | Extérieur (balcon/terrasse/jardin) | +3 à +8 % selon surface extérieure |
   | Parking/box | +2 à +5 % |
   | État à rénover | −10 à −15 % |
   | DPE F/G | −5 à −8 % |
   | DPE A/B | +3 à +5 % |

   *(coefficients à calibrer avec quelques cas réels en phase de validation.)*
5. **Score de confiance** — Fonction du nombre de comparables trouvés et de leur dispersion (écart-type des prix/m²). Un score bas doit être affiché clairement côté appli consommatrice (ex: "estimation peu fiable, données insuffisantes").
6. **Résultat** — `estimatedValue = pricePerSqm_ajusté × surface`, stocké en `Valuation` avec horodatage.

## 5. API (endpoints V1)

```
POST /api/valuations
  body: { address, propertyType, surface, rooms, floor?, hasElevator?,
          hasOutdoor?, hasParking?, condition?, dpeClass?, sourceApp, externalRef? }
  → crée/retrouve le Property, calcule et retourne une Valuation

GET /api/valuations/:propertyId
  → historique des valorisations pour un bien

GET /api/properties?sourceApp=patrimo&externalRef=xxx
  → retrouver un bien déjà enregistré depuis l'appli appelante

POST /api/admin/dvf-import
  → déclenche l'ingestion/rafraîchissement du cache DVF pour un département donné
```

Toutes les routes protégées par header `Authorization: Bearer <API_TOKEN>`.

## 6. Pipeline d'ingestion DVF

- Script batch (pas temps réel) : télécharge les fichiers DVF (CSV) par département depuis data.gouv.fr, filtre sur ventes de logements (exclut locaux commerciaux, terrains), géocode si nécessaire, insère dans `DvfTransactionCache`.
- Déclenché manuellement au départ (`POST /api/admin/dvf-import`), à automatiser en V2 (cron Vercel, 2x/an au rythme de publication DVF).
- V1 : périmètre = les 8 départements d'Île-de-France dès le départ (75, 77, 78, 91, 92, 93, 94, 95).
  - Priorité d'ingestion sur **77 (Seine-et-Marne)** et **94 (Val-de-Marne)** pour le calibrage initial avant d'ingérer le reste.
  - Les 6 autres départements sont ingérés dans la foulée avec le même pipeline, sans logique différente.

## 7. Roadmap

**V1 (MVP)**
- Géocodage BAN + algorithme de comparables DVF de base (sans DPE)
- Ingestion DVF manuelle, départements limités à l'Île-de-France
- 3 endpoints ci-dessus, auth par token simple
- Pas d'interface — consommé uniquement via API par les applications clientes

**V2**
- Ajustement DPE, automatisation de l'ingestion DVF (cron)
- Interface d'administration simple pour visualiser/recalibrer les coefficients d'ajustement
- Extension à d'autres départements à la demande
- Webhook ou notification quand une nouvelle valorisation diverge fortement de la précédente (utile pour Patrimo)

## 8. Intégration des applications clientes

- **Patrimo** : appelle `/api/valuations` pour chaque bien détenu, stocke les résultats dans son propre suivi patrimonial.
- **Autres clients** : valorisation ponctuelle ou à la demande, en passant `sourceApp` + `externalRef` dans la requête.

**Fréquence de revalorisation :**
- **Patrimo** : revalorisation automatique **1x/mois** pour chaque bien suivi. Le calcul lui-même est rapide, et le recalcul mensuel garde une courbe régulière et lisible dans l'historique de valorisation.

## 9. Points ouverts à valider avant développement

1. ~~Départements à couvrir en V1~~ — tranché : les 8 départements d'Île-de-France dès le départ, ingestion priorisée sur 77 et 94 (voir section 6)
2. Calibrage des coefficients d'ajustement — à tester sur 2-3 biens connus pour vérifier la cohérence du résultat
3. ~~Nom définitif du service~~ — tranché : **Estima**
