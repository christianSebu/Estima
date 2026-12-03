# Estima — Specs d'amélioration du moteur de valorisation

> À donner à Claude Code à la racine du repo (`C:\Source\Estima`). Travailler phase par phase, dans l'ordre. Une phase = une branche/PR, avec tests. Ne pas passer à la phase suivante sans avoir mesuré l'effet avec le backtest.

## 0. Contexte

Estima valorise un bien (adresse + caractéristiques) à partir des ventes DVF (geo-dvf), avec médiane pondérée `récence × proximité`, ajustements multiplicatifs et score de confiance. Il est consommé par Patrimo (`src/lib/estima/client.ts`) et sera réutilisé par Locatis.

Fichiers clés : `src/lib/dvf/geodvf.ts`, `src/lib/dvf/ingest.ts`, `src/lib/valuation/{comparables,pricing,adjustments,valuate,property}.ts`, `src/lib/geocoding/ban.ts`, `prisma/schema.prisma`.

Stack : Next.js + Postgres (Neon) + Prisma.

## 1. Règles de travail (valables pour toutes les phases)

1. **Vérifier avant de corriger.** Les constats ci-dessous viennent d'une analyse externe (Gemini) non vérifiée. Pour chaque point, confirmer dans le code que le problème existe réellement (citer fichier et ligne), sinon l'écarter et le signaler.
2. **Ne pas inventer de coefficients.** Tout coefficient, seuil ou poids doit être soit calibré par le backtest, soit explicitement marqué « valeur provisoire » dans une constante nommée et documentée.
3. **Mesurer chaque changement.** Après chaque phase, relancer le backtest et consigner le résultat (voir 2.4).
4. **Compatibilité API.** Ne casser aucun champ existant consommé par Patrimo. Les nouveaux champs sont additifs.
5. **Traçabilité.** Tout ajustement ou filtre appliqué doit apparaître dans `methodology` / `factors`.
6. **Tests.** Chaque règle de filtrage ou de calcul a un test unitaire avec cas limites.
7. **Pas de dépendance lourde** sans nécessité. Le projet reste en TypeScript.

## Phase 0 — Backtest et tests (à faire en premier)

### Objectif
Disposer d'une mesure objective de la qualité des estimations pour juger toutes les phases suivantes.

### 0.1 Suite de tests
- Mettre en place un framework de test (Vitest recommandé) si absent. Ajouter le script `npm test` dans `package.json`.
- Tests unitaires sur `pricing.ts` (médiane pondérée, score de confiance), `adjustments.ts`, `comparables.ts` avec des jeux de données synthétiques.

### 0.2 Script de backtest leave-one-out
- Créer `scripts/backtest.ts` (exécutable via `npm run backtest`).
- Pour un échantillon de ventes DVF présentes en base (paramètres : `--departement`, `--propertyType`, `--limit`, `--seed`, `--from`, `--to`) :
  1. masquer la vente testée (ne pas la compter dans les comparables, ni les ventes postérieures à elle pour éviter la fuite temporelle : n'utiliser que les ventes **antérieures** à la date de la vente testée) ;
  2. appeler le moteur de valorisation avec les caractéristiques de la vente ;
  3. comparer l'estimation au prix réel.
- Métriques à produire : **MdAPE** (erreur absolue relative médiane), **MAPE**, **biais médian** (signé), **taux de couverture de la fourchette** (% de prix réels dans P25–P75), répartition par `confidenceScore` (l'erreur doit baisser quand la confiance monte), taux d'échec (estimation impossible).
- Sortie : tableau console + fichier JSON horodaté dans `backtests/` (non versionné sauf le baseline).
- Segmenter les résultats : appartement / maison, par département, par tranche de volume de comparables.

### 0.3 Baseline
- Exécuter le backtest sur le code actuel et committer `backtests/baseline.json` + un résumé dans `docs/backtest.md`.

### 0.4 Suivi
- Chaque phase ajoute une ligne dans `docs/backtest.md` : date, phase, MdAPE/biais/couverture avant → après.

### Critères d'acceptation
- `npm test` et `npm run backtest` fonctionnent en local.
- Le backtest est reproductible (seed fixe) et sans fuite temporelle.
- Baseline documenté.

## Phase 1 — Qualité des données DVF

Fichiers : `geodvf.ts`, `ingest.ts`, `pricing.ts`, `schema.prisma`.

### 1.1 Exclure les mutations mixtes
- Vérifier si `residential.length !== 1` laisse passer des mutations contenant aussi un local commercial/industriel (ex. `1 Maison` + `1 Local industriel, commercial ou assimilé`).
- Règle cible : ne retenir une mutation comme comparable que si **tous** les locaux de la mutation sont résidentiels (maison/appartement) et qu'il n'y a qu'un seul local résidentiel principal. Écarter les mutations multi-lots où `valeur_fonciere` ne peut pas être attribuée à un seul bien.
- Décider avec le code existant si le filtre se fait à l'ingestion (préféré, flag/colonne `isMixed`) ou à la lecture. Ajouter une migration Prisma si nécessaire et un re-calcul pour les données déjà en base.

### 1.2 Filtrage des outliers
- Plancher dur : exclure `valeur_fonciere` < seuil minimal et `surface` < seuil minimal (constantes nommées, valeurs de départ à justifier, ex. surface ≥ 9 m²).
- Filtre statistique sur `pricePerSqm` du jeu de comparables retenu : bornes IQR (Tukey, k=1.5) ou [P5, P95]. Comparer les deux au backtest et garder la meilleure.
- Le filtre ne doit s'appliquer que si le nombre de comparables est suffisant (seuil nommé), sinon ne rien retirer.
- Corriger le calcul de `confidenceScore` pour qu'un extrême résiduel ne le fasse pas tomber à 0 (envisager MAD ou écart-type robuste plutôt que `mean`/`stdDev`).
- Exposer dans `methodology` le nombre de comparables écartés et la raison.

### 1.3 Exploiter `surface_terrain` et `nombre_pieces_principales`
- Vérifier la présence de ces champs dans les CSV geo-dvf et leur stockage dans `DvfTransactionCache` ; les ajouter au schéma et à l'ingestion si absents.
- Pour les maisons : permettre la comparaison à foncier équivalent (pondération par similarité de terrain). Pour les appartements : similarité de nombre de pièces.
- Ne pas encore migrer vers DVF+ Cerema (hors périmètre, à évaluer plus tard).

### 1.4 Index SQL
- Ajouter un index composite sur `DvfTransactionCache` (`propertyType`, `transactionDate`, `latitude`, `longitude`). Vérifier avec `EXPLAIN` l'effet sur `queryByRadius`, y compris en multi-départements.

### Critères d'acceptation
- Tests unitaires pour chaque filtre (cas : prix 1 €, surface 1 m², mutation mixte, jeu trop petit pour filtrer).
- Backtest : MdAPE non dégradé, `confidenceScore` plus discriminant, aucun score à 0 dû à un seul outlier.

## Phase 2 — Sélection des comparables

Fichiers : `comparables.ts`, `pricing.ts`.

### 2.1 Effet frontière communale
- Vérifier le comportement : si `sameCommune` renvoie ≥ 5 ventes, aucune recherche par rayon n'est faite.
- Nouvelle logique : recherche par **rayon serré toutes communes confondues** d'abord, élargissement progressif (paliers nommés, ex. 300 m → 600 m → 1 km → 2 km) jusqu'à un nombre cible de comparables. La commune n'est plus un critère d'arrêt, seulement un bonus éventuel de pondération.
- Les paliers et le nombre cible sont des constantes calibrées par le backtest.

### 2.2 Fenêtre temporelle
- Privilégier 12 mois quand le volume est suffisant, repli à 24 mois (puis plus si nécessaire), en tracant la fenêtre retenue dans `methodology`.

### 2.3 Pondération
- Ajouter à la pondération actuelle `récence × proximité` : **similarité de surface** et **même `section` cadastrale** (déjà dans `DvfTransactionCache.section`) comme surpondération du micro-quartier.
- Chaque poids est un paramètre nommé ; tester plusieurs valeurs au backtest et retenir les meilleures (pas de valeurs au hasard).

### Critères d'acceptation
- Tests : bien en limite de commune, volume faible, volume élevé.
- Backtest : amélioration (ou au minimum non-dégradation) du MdAPE, notamment sur les biens en limite de commune. Documenter.

## Phase 3 — Réindexation temporelle (Notaires-INSEE)

Fichiers : nouveau module `src/lib/market-index/`, `pricing.ts`.

### 3.1 Source des indices
- Séries trimestrielles Notaires-INSEE des prix des logements anciens (appartements, maisons, ensemble), base 100 = 2015, **à la granularité disponible** (France métropolitaine, Île-de-France, et zones plus fines si publiées). Ne pas supposer de granularité communale.
- **Les codes `idbank` suivants viennent d'une source non vérifiée : les confirmer sur la page INSEE de la série avant de les utiliser** (Ensemble 010567059 CVS / 010567058 brut ; Appartements 010567057 / 010567056 ; Maisons 010567061 / 010567060).
- Accès : l'API `api.insee.fr` demande un jeton Bearer ; alternatives sans jeton : export CSV de la page série INSEE ou API Melodi. Choisir l'option la plus simple et la plus robuste, et la documenter. Les secrets vont en variables d'environnement, jamais dans le repo.

### 3.2 Stockage
- Table Prisma `MarketIndex` (série, zone, période, valeur, date d'import) + script d'import idempotent (`npm run import:indices`) rafraîchissable chaque trimestre.

### 3.3 Application
- Pour chaque comparable : `prix_ajusté = prix × indice(date_valorisation) / indice(date_vente)`, avec série choisie selon `propertyType` et la zone la plus fine disponible.
- Option activable (feature flag) pour comparer avant/après au backtest. Si le trimestre courant n'est pas publié, utiliser le dernier connu.
- Tracer l'indice utilisé et le facteur appliqué dans `methodology`.

### Critères d'acceptation
- Tests : calcul de facteur, trimestre manquant, série absente.
- Backtest avec/sans réindexation : documenter l'écart. Si l'effet est négatif, laisser le flag désactivé par défaut.

## Phase 4 — Ajustements du prix

Fichiers : `adjustments.ts`, `valuate.ts`.

### 4.1 Compléter les ajustements
- **`dpeClass`** : déjà stocké dans `Property` et envoyé par Patrimo mais ignoré. L'intégrer, avec **prudence** : les comparables DVF contiennent déjà l'effet moyen du DPE du marché. Coefficient par classe (A–G) à **calibrer** (backtest sur DPE ADEME si disponible, sinon valeur provisoire documentée, désactivable).
- **`PropertyCondition.NEUF`** : les VEFA sont exclues de DVF, les comparables sont dans l'ancien. Définir un traitement explicite (ajustement ou avertissement de confiance réduite).
- **RDC (`floor === 0`)** pour les appartements : traiter explicitement.
- **Double comptage maisons** : ne pas appliquer `hasOutdoor` et `hasParking` aux `MAISON` quand le comparable DVF intègre déjà terrain/stationnement (utiliser `surface_terrain` de la phase 1.3 si possible).

### 4.2 Calibration
- Pour chaque coefficient : paramètre nommé, valeur justifiée, test unitaire, trace dans `factors`. Mesurer l'apport individuel au backtest quand les données le permettent (sinon laisser désactivé par défaut et le dire).

### Critères d'acceptation
- Aucun coefficient « magique » sans documentation.
- Backtest : pas de dégradation. Les ajustements non prouvés sont désactivés par défaut.

## Phase 5 — API explicable

Fichiers : `valuate.ts`, route API, client Patrimo (`src/lib/estima/client.ts` dans le repo Patrimo).

### Réponse enrichie (champs additifs)
- `range` : fourchette P25–P75 (pondérés) en €/m² et en €.
- `adjustments` : liste des facteurs appliqués (`factors`) avec libellé, valeur et raison.
- `comparables` : N comparables principaux retenus (date, adresse approx., surface, prix, prix/m², distance, poids, prix réindexé si phase 3).
- `methodology` : filtres appliqués, fenêtre temporelle, rayon retenu, indice utilisé, nombre de comparables écartés.
- `confidenceScore` inchangé en nom, avec sa définition documentée.

### Critères d'acceptation
- Aucun champ existant supprimé ou renommé. Types TypeScript du contrat mis à jour et partagés avec Patrimo.
- Documentation du contrat de réponse (`docs/api.md`).

## Phase 6 — Enrichissements open data (optionnelle, après mesure)

À n'entreprendre que si les phases 1–5 sont stabilisées et que le backtest justifie l'effort.

- **ADEME DPE** (`dpe03existant`, `dpe02neuf`) : auto-compléter `dpeClass` et estimer une décote/surcote **relative au parc voisin**.
- **BDNB (CSTB)** : période de construction, typologie du bâtiment pour comparer des biens de même époque.
- **DVF+ Cerema** : à évaluer si les mutations mixtes restent un problème après la phase 1.
- Écartés pour l'instant : carte des loyers ANIL et Géorisques (hors périmètre de la valorisation).

## Hors périmètre (limite connue)
Aucune base publique ne donne l'état intérieur réel, l'exposition/vue/calme ni la situation de copropriété. Ces critères restent déclaratifs côté Patrimo, et Estima fournit une **fourchette**, pas un prix unique.

## Livrables attendus par phase
1. Code + migration Prisma éventuelle.
2. Tests unitaires verts.
3. Backtest relancé, ligne ajoutée à `docs/backtest.md` (avant → après).
4. Courte note listant ce qui a été vérifié, écarté ou laissé désactivé, et pourquoi.
