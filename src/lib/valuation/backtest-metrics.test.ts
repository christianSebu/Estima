import { test } from "node:test";
import assert from "node:assert/strict";
import { mesurer, trancheVolume, trancheConfiance, correlationRangs, type ResultatBacktest } from "./backtest-metrics";

const r = (estimation: number | null, reel: number, dansFourchette: boolean | null = true): ResultatBacktest => ({
  propertyType: "APPARTEMENT",
  departement: "77",
  comparables: 10,
  confiance: 0.5,
  estimation,
  reel,
  dansFourchette,
});

test("métriques : MdAPE, MAPE, biais médian signé, couverture, taux d'échec", () => {
  const m = mesurer([r(110, 100), r(90, 100, false), r(130, 100), r(null, 100, null)]);
  assert.equal(m.echantillon, 4);
  assert.equal(m.echecs, 1);
  assert.equal(m.tauxEchec, 0.25);
  // erreurs relatives : +0,10 ; −0,10 ; +0,30
  assert.ok(Math.abs(m.mdape! - 0.1) < 1e-9);
  assert.ok(Math.abs(m.mape! - 0.5 / 3) < 1e-9);
  assert.ok(Math.abs(m.biaisMedian! - 0.1) < 1e-9);
  assert.ok(Math.abs(m.couverture! - 2 / 3) < 1e-9);
});

test("métriques : nombre pair d'erreurs, la médiane est la moyenne des deux centrales", () => {
  const m = mesurer([r(110, 100), r(120, 100), r(80, 100), r(100, 100)]);
  // |erreurs| triées : 0 ; 0,1 ; 0,2 ; 0,2 → médiane 0,15
  assert.ok(Math.abs(m.mdape! - 0.15) < 1e-9);
});

test("métriques : uniquement des échecs, pas de chiffre inventé", () => {
  const m = mesurer([r(null, 100, null)]);
  assert.deepEqual([m.mdape, m.mape, m.biaisMedian, m.couverture], [null, null, null, null]);
  assert.equal(m.tauxEchec, 1);
});

test("tranches : volume de comparables et score de confiance", () => {
  assert.deepEqual([0, 4, 5, 14, 15, 49, 50].map(trancheVolume), ["0-4", "0-4", "5-14", "5-14", "15-49", "15-49", "50+"]);
  assert.deepEqual([0, 0.19, 0.2, 0.79, 0.8, 1].map(trancheConfiance), ["0.0-0.2", "0.0-0.2", "0.2-0.4", "0.6-0.8", "0.8-1.0", "0.8-1.0"]);
});

test("corrélation de rangs (Spearman) : -1 quand l'erreur baisse toujours avec la confiance", () => {
  assert.equal(correlationRangs([0.1, 0.5, 0.9], [0.3, 0.2, 0.1]), -1);
  assert.equal(correlationRangs([0.1, 0.5, 0.9], [0.1, 0.2, 0.3]), 1);
  assert.equal(correlationRangs([0.5], [0.1]), null);
});

test("métriques : la corrélation confiance–erreur est mesurée sur les estimations réussies", () => {
  const avec = (confiance: number, estimation: number | null): ResultatBacktest => ({ ...r(estimation, 100), confiance });
  const m = mesurer([avec(0.9, 101), avec(0.5, 110), avec(0.1, 140), avec(0.7, null)]);
  assert.equal(m.correlationConfianceErreur, -1);
});
