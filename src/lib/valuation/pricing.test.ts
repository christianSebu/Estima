import { test } from "node:test";
import assert from "node:assert/strict";
import { computeReferencePrice, weightedQuantile, proximityWeight } from "./pricing";
import type { Comparable } from "./comparables";

const vente = (pricePerSqm: number, opts: Partial<Comparable> = {}): Comparable => ({
  id: `c${pricePerSqm}`,
  inseeCode: "77108",
  price: pricePerSqm * 50,
  surface: 50,
  pricePerSqm,
  transactionDate: new Date(Date.UTC(2025, 0, 1)),
  distanceKm: 0.5,
  recencyWeight: 1,
  ...opts,
});

test("médiane pondérée : à poids égaux, la valeur centrale", () => {
  const r = computeReferencePrice([vente(3000), vente(4000), vente(5000)]);
  assert.equal(r.pricePerSqm, 4000);
  assert.equal(r.comparablesUsed, 3);
});

test("médiane pondérée : une vente lointaine et ancienne pèse moins", () => {
  // 3 000 €/m² proche et récent (poids 1) contre deux ventes à 5 000 €/m² lointaines et anciennes.
  const r = computeReferencePrice([
    vente(3000),
    vente(5000, { distanceKm: 20, recencyWeight: 0.3 }),
    vente(5100, { distanceKm: 20, recencyWeight: 0.3 }),
  ]);
  assert.equal(r.pricePerSqm, 3000);
});

test("aucun comparable : pas de prix, confiance nulle", () => {
  assert.deepEqual(computeReferencePrice([]), {
    pricePerSqm: null,
    confidenceScore: 0,
    comparablesUsed: 0,
    range: null,
  });
});

test("quantile pondéré : P25 et P75 d'une série régulière", () => {
  const valeurs = [1, 2, 3, 4, 5, 6, 7, 8].map((value) => ({ value, weight: 1 }));
  assert.equal(weightedQuantile(valeurs, 0.25), 2);
  assert.equal(weightedQuantile(valeurs, 0.5), 4);
  assert.equal(weightedQuantile(valeurs, 0.75), 6);
  assert.equal(weightedQuantile([], 0.5), null);
});

test("fourchette P25–P75 exposée avec le prix de référence", () => {
  const r = computeReferencePrice([1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000].map((p) => vente(p)));
  assert.deepEqual(r.range, { p25: 2000, p75: 6000 });
});

test("proximité : poids plein jusqu'à 1 km, plancher 0,3 à 20 km et au-delà", () => {
  assert.equal(proximityWeight(0.4), 1);
  assert.ok(Math.abs(proximityWeight(20) - 0.3) < 1e-9);
  assert.ok(Math.abs(proximityWeight(45) - 0.3) < 1e-9);
  assert.ok(proximityWeight(10) < 1 && proximityWeight(10) > 0.3);
});

test("confiance : 15 comparables identiques = 1 ; trop dispersés = 0", () => {
  assert.equal(computeReferencePrice(Array.from({ length: 15 }, () => vente(4000))).confidenceScore, 1);
  const disperses = [1000, 9000, 1000, 9000, 1000, 9000].map((p, i) => vente(p, { id: `d${i}` }));
  assert.equal(computeReferencePrice(disperses).confidenceScore, 0);
});

test("confiance : un seul extrême fait aujourd'hui chuter le score (constat phase 1.2)", () => {
  const sains = Array.from({ length: 14 }, (_, i) => vente(4000 + i * 10, { id: `s${i}` }));
  const avecExtreme = [...sains, vente(40000, { id: "extreme" })];
  assert.ok(computeReferencePrice(sains).confidenceScore > 0.8);
  // Comportement actuel documenté, à corriger en phase 1.2 (MAD / écart-type robuste).
  assert.equal(computeReferencePrice(avecExtreme).confidenceScore, 0);
});
