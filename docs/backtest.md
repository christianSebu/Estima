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

## Suivi des phases

| Date | Phase | MdAPE | Biais | Couverture | Note |
|---|---|---|---|---|---|
| 03/12/2026 | 0 — baseline | 13,8 % | +0,7 % | 50,2 % | Référence |
