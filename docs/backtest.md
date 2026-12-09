# Backtest du moteur de valorisation

Mesure objective de la qualité des estimations, pour juger chaque phase des
specs d'amélioration (`SPECS-estima-ameliorations.md`).

## Méthode

`npm run backtest` tire un échantillon reproductible de ventes DVF du cache
(tri par `md5(id || graine)`), puis valorise chacune **comme si elle était
inconnue** :

- la vente testée est exclue de ses propres comparables (`excludeId`) ;
- seules les ventes **antérieures** à sa date servent de comparables (borne
  `transactionDate < referenceDate` ajoutée à `selectComparables`) : pas de
  fuite temporelle. En production, la référence étant aujourd'hui, cette
  borne ne change rien.

Les ventes DVF ne décrivent ni l'étage, ni l'extérieur, ni l'état : les
ajustements valent 1. Le backtest mesure donc la sélection des comparables et
le prix de référence (médiane pondérée).

Paramètres : `--departement 77`, `--propertyType APPARTEMENT|MAISON`,
`--limit 500`, `--seed estima`, `--from 2025-01-01`, `--to 2026-01-01`,
`--baseline` (écrit `backtests/baseline.json`, seul résultat versionné).

### Métriques

| Métrique | Définition |
|---|---|
| MdAPE | erreur absolue relative médiane, `médiane(|estimation − réel| / réel)` — **mesure principale** |
| MAPE | erreur absolue relative moyenne (sensible aux prix aberrants, voir plus bas) |
| Biais | erreur relative signée médiane (> 0 : surestimation) |
| Couverture | part des prix réels compris dans la fourchette P25–P75 pondérée |
| Échecs | part des ventes sans estimation possible |

Résultats segmentés par type, département, nombre de comparables et score de
confiance (l'erreur doit baisser quand la confiance monte).

### Tests

`npm test` lance les tests unitaires (testeur intégré de Node via `tsx`,
comme Patrimo). Vitest, recommandé par la spec, n'a pas été ajouté : le
testeur de Node suffit et la règle 7 écarte les dépendances non nécessaires.

## Baseline — 3 décembre 2026 (méthodologie v1)

2 000 ventes de 2025 (graine `estima`), Île-de-France (75, 77, 78, 91, 92,
93, 94, 95), cache DVF 2023–2025 (352 408 ventes).

| Segment | n | MdAPE | Biais | Couverture |
|---|---|---|---|---|
| **Global** | 2 000 | **13,8 %** | +0,7 % | 50,2 % |
| Appartements | 1 459 | 13,7 % | +0,1 % | 50,4 % |
| Maisons | 541 | 14,3 % | +2,3 % | 49,9 % |
| 5–14 comparables | 177 | 17,2 % | 0,0 % | 46,9 % |
| 15–49 comparables | 336 | 13,9 % | +1,6 % | 47,6 % |
| 50+ comparables | 1 487 | 13,6 % | +0,5 % | 51,2 % |
| Confiance 0,0–0,2 | 425 | 15,5 % | +0,3 % | 54,4 % |
| Confiance 0,2–0,4 | 471 | 14,6 % | +2,0 % | 52,2 % |
| Confiance 0,4–0,6 | 876 | 13,8 % | −0,6 % | 47,7 % |
| Confiance 0,6–0,8 | 225 | 10,7 % | +1,4 % | 48,9 % |
| Confiance 0,8–1,0 | 3 | 26,5 % | +26,5 % | 0 % |

Aucun échec. Détail par département dans `backtests/baseline.json`.

### Constats

- **MAPE inutilisable (13 512 %)** : le cache contient des ventes à prix
  symbolique ou à surface aberrante (596 ventes à moins de 1 000 €, 3 278 sous
  500 €/m², 825 au-dessus de 30 000 €/m², 655 de moins de 9 m²). Une vente à
  1 € testée contre une estimation normale donne une erreur relative de
  plusieurs milliers de %. À traiter en phase 1.2 (planchers et filtre des
  extrêmes) ; d'ici là, MdAPE fait foi.
- **Le score de confiance discrimine peu** : MdAPE de 15,5 % à 10,7 % entre
  les tranches basses et hautes, et presque aucune estimation au-dessus de
  0,8. Cohérent avec le constat de la phase 1.2 (un seul extrême suffit à
  faire chuter le score, test `pricing.test.ts`).
- **La couverture vaut 50 %**, ce qu'on attend d'une fourchette P25–P75
  correctement centrée.

## Phase 1 — Qualité des données DVF (3 décembre 2026)

### Vérifié, corrigé

- **1.1 Mutations mixtes : confirmé.** `residential.length !== 1` laissait
  passer un logement vendu avec un local commercial (en Lozère 2024 : 43
  ventes sur 722 retenues, soit 6 %, ex. appartement de 85 m² + commerce de
  12 m² pour 259 000 €). Ces mutations sont écartées **à l'import**.
  Dépendances (cave, garage) et parcelles nues restent admises.
- **1.2 Planchers : appliqués à l'import** — prix ≥ 10 000 € (`PRIX_MINIMUM`,
  valeur provisoire) et surface ≥ 9 m² (`SURFACE_MINIMUM`, minimum légal d'un
  logement décent). Réimport des 8 départements : 352 408 → 345 039 ventes
  (−2,1 %).
- **1.2 Confiance : confirmé** qu'un seul extrême la faisait tomber à 0
  (test). Remplacée par une dispersion robuste (1,4826 × MAD / médiane).
- **1.3 Pièces et terrain** : présents dans geo-dvf (pièces renseignées pour
  100 % des ventes, terrain pour 99 % des maisons en Lozère), désormais stockés
  (`rooms`, `landSurface` = somme des parcelles distinctes de la mutation).
- **1.4 Index** : la spec proposait `(propertyType, transactionDate,
  latitude, longitude)`. Mesuré avec `EXPLAIN ANALYZE` (appartements
  40–60 m² autour de Meaux, 24 mois) : 35 ms sans index, 26 ms dans cet
  ordre, **8 ms** avec `(propertyType, latitude, longitude, transactionDate)`,
  retenu.

### Comparé au backtest, puis tranché

Trois échantillons de 2 000 à 3 000 ventes (graines `estima`, `graine2`,
`graine3`), pour ne pas choisir sur du bruit (incertitude de la corrélation
≈ ±0,02 sur 2 000 ventes). Métrique ajoutée : **corrélation de Spearman
entre confiance et erreur**, la plus négative possible.

| Choix | Résultat | Décision |
|---|---|---|
| Filtre des extrêmes IQR (Tukey k = 1,5) | MdAPE identique, couverture −1,5 à −2,3 pts | non retenu |
| Filtre P5–P95 | MdAPE +0,2 pt, couverture −3,8 pts | non retenu |
| Confiance MAD au lieu de l'écart-type | corrélation −0,180 à −0,188 contre −0,145 à −0,175 | **retenu** |
| Pénalité par pièce d'écart (appartements) 0,3 | MdAPE −0,4 / 0 / −0,1 pt, couverture stable | **retenu** |
| Même pénalité sur les maisons | MdAPE +0,3 pt | non retenu (appartements seulement) |
| Similarité de terrain (maisons), exposant 0,5–1 | MdAPE −0,2 / 0 / +0,4 pt selon l'échantillon | non retenu (désactivé, `exposantTerrain = 0`) |

Le filtre des extrêmes reste disponible (`ecarterExtremes`, option
`--filtre`) : à retester en phase 2, quand les comparables viendront d'un
rayon plus large. Le terrain n'est de toute façon pas transmis par l'API
aujourd'hui (Patrimo n'envoie pas de surface de terrain).

### Résultat (2 000 ventes 2025, graine `estima`)

| Segment | MdAPE | Biais | Couverture |
|---|---|---|---|
| **Global** | **13,1 %** (13,8 %) | +0,6 % | 50,6 % |
| Appartements | 13,0 % (13,7 %) | +0,5 % | 51,2 % |
| Maisons | 13,5 % (14,3 %) | +1,5 % | 49,3 % |
| Confiance 0,0–0,2 | 24,2 % | −3,4 % | 49,1 % |
| Confiance 0,2–0,4 | 17,5 % | −0,9 % | 51,4 % |
| Confiance 0,4–0,6 | 15,0 % | +1,5 % | 50,5 % |
| Confiance 0,6–0,8 | 10,8 % | +0,5 % | 51,1 % |
| Confiance 0,8–1,0 | 7,5 % | +4,1 % | 37,5 % |

Entre parenthèses, le baseline. L'erreur baisse désormais à chaque tranche
de confiance (baseline : 15,5 % → 10,7 % seulement, et presque aucune
estimation au-dessus de 0,8). MAPE : 13 512 % → 28,6 %, la queue restante
venant de ventes réelles atypiques (MAPE 53 % à Paris).

Note : l'échantillon diffère légèrement du baseline (les ventes écartées à
l'import n'y figurent plus) ; l'effet du seul nettoyage, à code égal, est
MdAPE 13,8 % → 13,1 %.

## Phase 2 — Sélection des comparables (4 décembre 2026)

### Vérifié

- **2.1 Effet frontière : confirmé.** Dès que la commune comptait 5 ventes
  comparables, aucune recherche par rayon n'était faite : toute la commune
  comptait (même ses quartiers éloignés) et les voisins immédiats de la
  commune d'à côté étaient ignorés.
- **2.2 Fenêtre fixe : confirmé** (toujours 24 mois).

### Nouvelle sélection : paliers

Rayon toutes communes confondues, élargi par paliers (0,3 → 0,6 → 1 → 2 →
3 → 5 → 8 → 12 → 20 km), fenêtre 12 → 24 → 36 mois, jusqu'à une cible de
comparables (`choisirParPaliers`, testé : limite de commune, volume faible,
volume élevé). Rayon et fenêtre retenus sont renvoyés par `selectComparables`
(exposés par l'API en phase 5). L'ancienne méthode reste disponible
(`--strategie commune`).

| Réglage (graine `estima`, 2 000 ventes) | MdAPE | Couverture | Corrélation |
|---|---|---|---|
| Commune (phase 1) | 13,1 % | 50,6 % | −0,191 |
| Paliers, fenêtre d'abord, cible 8 | 12,0 % | 47,6 % | −0,129 |
| Paliers, fenêtre d'abord, cible 15 | 12,5 % | 49,6 % | −0,180 |
| **Paliers, fenêtre d'abord, cible 20** | **12,3 %** | **50,0 %** | **−0,198** |
| Paliers, fenêtre d'abord, cible 30 | 12,3 % | 51,1 % | −0,210 |
| Paliers, rayon d'abord, cible 20 | 12,8 % | 50,3 % | −0,209 |

Élargir la fenêtre avant le rayon est meilleur pour toutes les cibles. La
cible 20 est retenue : la cible 8 gagne un peu d'erreur mais perd en
couverture et en discrimination de la confiance. Gain confirmé sur les
autres échantillons (commune → paliers cible 20) : `graine2` 13,7 → 12,9 %,
`graine3` 12,9 → 11,9 %. Commencer directement à 24 mois ne gagne que
0,1 pt : la fenêtre de 12 mois est gardée, comme le prévoit la spec.

### Pondération (2.3)

| Poids | Effet sur MdAPE | Décision |
|---|---|---|
| Similarité de surface (exposant 0,5 à 2) | nul (comparables déjà à ±20 %) | non retenu |
| Bonus même commune (×1,25 à ×2) | nul ou ±0,1 pt | non retenu |
| **Bonus même section cadastrale ×3** | −0,3 / −0,3 / −0,2 pt sur trois échantillons, couverture stable | **retenu** |

La section du bien estimé est obtenue en production auprès de l'API Carto
de l'IGN (cadastre, sans clé), avec un délai de 5 s : en cas d'échec,
l'estimation se fait sans le bonus.

Le filtre des extrêmes (phase 1) a été retesté avec les paliers : −0,2 / +0,1
pt, couverture −2 à −3 pts. Toujours non retenu.

### Résultat

Réglage par défaut (méthodologie v3), graine `estima` : **MdAPE 12,0 %**
(13,1 % en phase 1, 13,8 % au baseline), couverture 50,0 %, corrélation
confiance–erreur −0,169. Graine `graine2` : 12,6 %.

Le backtest final complet (segments, biais) n'a pas pu être relancé : le
projet Neon d'Estima a atteint son quota mensuel pendant les mesures de cette
phase (voir plus bas).

### Quota Neon

Les backtests lisent beaucoup de lignes (jusqu'à 36 mois de ventes dans un
rayon de 2 km, pour chacune des 2 000 ventes, une trentaine de fois dans
cette phase) : le quota gratuit du projet Neon d'Estima a été dépassé le
4 décembre 2026. À l'avenir : limiter les comparaisons à 1 000 ventes, ou
lancer les backtests sur une copie locale de la base.

## Phase 3 — Réindexation temporelle (4 décembre 2026)

### Vérifié

- Les six codes `idbank` de la spec sont exacts (titres lus sur la BDM INSEE) :
  Ensemble 010567059 CVS / 010567058 brut, Appartements 010567057 / 010567056,
  Maisons 010567061 / 010567060 — tous « France métropolitaine ».
- Granularité réellement publiée : France métropolitaine, France hors Mayotte,
  Province, Île-de-France, Paris (appartements seulement), chacun des sept
  autres départements franciliens, et trois régions (Hauts-de-France,
  Auvergne-Rhône-Alpes, PACA). Rien à la commune. Les séries par
  agglomération (Lyon, Marseille, Lille) ne sont pas utilisées : il faudrait
  la liste de leurs communes.
- Seules les séries nationales existent en CVS : on prend partout les séries
  **brutes**, pour que zone fine et zone large se comparent.

### Choix

- **Accès** : flux SDMX public de la BDM INSEE (`bdm.insee.fr/series/sdmx`),
  sans jeton ni secret.
- **Stockage** : `src/lib/market-index/indices.json` (29 séries, 2014-T1 →
  2026-T3, 35 Ko) plutôt qu'une table `MarketIndex`. Écart à la spec 3.2 :
  la base est hors quota, et un fichier versionné évite une requête par
  estimation. `npm run import:indices` le régénère (idempotent) ; à relancer
  chaque trimestre, puis committer et déployer.
- **Application** : `prix × indice(trimestre de valorisation) / indice(trimestre
  de vente)`, série de la zone la plus fine du bien, repli vers la zone plus
  large, puis la France. Trimestre non publié : dernier connu. Vente
  antérieure à la série : prix inchangé.
- **Backtest sans fuite** : `indicesPubliesAu` ne garde que les trimestres
  publiés à la date de la vente testée (délai de publication ≈ 5 mois).
- **Trace** : série et trimestre ajoutés à `methodology`
  (`v3+indice:010567014@2026-Q3`) quand la réindexation est active.

### Résultat

**Pas encore mesuré** (base Neon hors quota). Le flag
`REINDEXATION_PAR_DEFAUT` reste à `false`. À faire à la réouverture :

```
npm run backtest -- --limit 1000
npm run backtest -- --limit 1000 --reindexation
```

À surveiller : les séries départementales brutes bougent de ±1,5 % d'un
trimestre à l'autre (Seine-et-Marne appartements : 110,6 → 108,3 entre
2025-T3 et 2025-T4), du bruit que la réindexation peut ajouter aux ventes
récentes.

## Phase 4 — Ajustements du prix (4 décembre 2026)

Les ventes DVF ne donnent ni l'étage, ni le DPE, ni l'état : **aucun de ces
ajustements n'est mesurable au backtest**, qui ne les voit pas (ils valent 1
sur les ventes testées). Règle appliquée : ce qui corrige une erreur
de logique est actif, ce qui ajoute un coefficient non prouvé est désactivé.

### Vérifié, corrigé (actif, méthodologie v4)

- **Double comptage maisons** (`adjustments.ts`) : extérieur (+5 %) et parking
  (+3,5 %) s'appliquaient aussi aux maisons, alors que le prix DVF d'une
  maison inclut déjà jardin et garage. Ils ne s'appliquent plus qu'aux
  appartements. Le terrain réel du bien n'étant pas transmis par l'API, la
  similarité de terrain (phase 1.3) n'est pas utilisable ici.
- **Neuf** : aucun traitement. Les VEFA sont absentes des comparables :
  prix estimé sur l'ancien sans prime inventée, et confiance × 0,7
  (`CONFIANCE_NEUF`, valeur provisoire).

### Prêts mais désactivés (`AJUSTEMENTS_PAR_DEFAUT`)

- **DPE** (`COEFFICIENTS_DPE`, provisoire) : écart à la classe D, de +5 % (A)
  à −7 % (G), ordre de grandeur réduit des études « valeur verte » des
  Notaires. À calibrer en rapprochant DVF et les DPE de l'ADEME (phase 6).
- **Rez-de-chaussée** d'appartement : −5 % (provisoire).

### Résultat

Backtest inchangé par construction (ajustements invisibles sur DVF). Effet
réel : une maison déclarée avec extérieur et parking est estimée ≈ 8,7 %
plus bas qu'en v3 (le double comptage disparaît).

## Sans base de données (08/12/2026)

Les ventes ne sont plus importées dans une base Postgres : elles sont lues à la
demande dans les fichiers geo-dvf **par commune** de data.gouv (communes
proches du bien d'après `src/lib/dvf/communes.json`). Le backtest découpe les
fichiers départementaux par commune dans `.dvf-cache/`, au même format.

**Équivalence avec la base** (graine, 2 000 ventes IDF 2025, réglages v4) :

| Échantillon | Avec la base | Sans base |
|---|---|---|
| `estima` | 12,0 % | 12,7 % |
| `graine2` | 12,6 % | 12,3 % |
| `graine3` | — | 12,5 % |

Écart moyen +0,2 pt sur les graines communes, dans le bruit : les identifiants
des ventes ont changé (`id_mutation` au lieu d'un identifiant de base), donc
les échantillons tirés ne sont plus les mêmes ventes. Les mutations à cheval
sur deux communes (seule différence de données) ne pèsent que 0,07 % des
ventes retenues.

**Rayon maximal** (1 000 ventes IDF, 300 ventes Lozère) :

| | 8 km | 20 km |
|---|---|---|
| Île-de-France | 12,4 % | 12,4 % (identique) |
| Lozère | 31,9 %, 2,3 % d'échecs, 37 ventes < 5 comparables | **30,4 %**, 0,3 % d'échecs, 6 ventes < 5 comparables |

Retenu : **20 km** (`RAYON_MAX_KM`), sans effet en ville, nettement mieux à
la campagne. Au plus 60 communes lues par chargement (`MAX_COMMUNES`).

**Réindexation (phase 3)** : 12,4 % sans, 12,6 % avec (1 000 ventes IDF) —
reste désactivée (`REINDEXATION_PAR_DEFAUT = false`).

## Suivi des phases

| Date | Phase | MdAPE | Biais | Couverture | Note |
|---|---|---|---|---|---|
| 03/12/2026 | 0 — baseline | 13,8 % | +0,7 % | 50,2 % | Référence |
| 03/12/2026 | 1 — données DVF | 13,1 % | +0,6 % | 50,6 % | Nettoyage import, confiance MAD, pièces ; corrélation confiance–erreur −0,191 |
| 04/12/2026 | 2 — comparables | 12,0 % | — | 50,0 % | Paliers (cible 20, fenêtre d'abord), section cadastrale ×3 ; corrélation −0,169 |
| 04/12/2026 | 3 — réindexation | 12,6 % (sans : 12,4 %) | — | — | Indices Notaires-INSEE, mesurée le 08/12/2026 : légèrement moins bonne, reste désactivée |
| 04/12/2026 | 4 — ajustements | inchangé | — | — | Non mesurable sur DVF ; double comptage maisons retiré, neuf = confiance réduite, DPE et RDC désactivés |
| 08/12/2026 | 5 — sans base | 12,5 % (moy. 3 × 2 000) | −1,0 à +0,8 % | 48,2–49,1 % | Fichiers geo-dvf par commune, rayon max 20 km, méthodologie v5 |
