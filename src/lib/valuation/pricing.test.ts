import { test } from "node:test";
import assert from "node:assert/strict";
import { computeReferencePrice, weightedQuantile, proximityWeight, ecarterExtremes, poidsSimilarite, SEUIL_FILTRAGE } from "./pricing";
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
  rooms: null,
  landSurface: null,
  section: null,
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
    ecartes: 0,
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
  assert.equal(computeReferencePrice(disperses, { dispersion: "ecart-type" }).confidenceScore, 0);
  assert.equal(computeReferencePrice(disperses, { dispersion: "mad" }).confidenceScore, 0);
});

const sains = Array.from({ length: 14 }, (_, i) => vente(4000 + i * 10, { id: `s${i}` }));
const avecExtreme = [...sains, vente(40000, { id: "extreme" })];

test("confiance (écart-type, ancien calcul) : un seul extrême fait chuter le score à 0", () => {
  const sansFiltre = { filtre: "aucun", dispersion: "ecart-type" } as const;
  assert.ok(computeReferencePrice(sains, sansFiltre).confidenceScore > 0.8);
  assert.equal(computeReferencePrice(avecExtreme, sansFiltre).confidenceScore, 0);
});

test("1.2 confiance robuste (MAD) : un seul extrême ne fait plus tomber le score", () => {
  const r = computeReferencePrice(avecExtreme, { filtre: "aucun", dispersion: "mad" });
  assert.ok(r.confidenceScore > 0.8, String(r.confidenceScore));
});

test("1.2 filtre IQR : l'extrême est écarté et compté", () => {
  const { retenus, ecartes } = ecarterExtremes(avecExtreme, "iqr");
  assert.equal(ecartes, 1);
  assert.ok(retenus.every((c) => c.pricePerSqm < 5000));
  assert.equal(computeReferencePrice(avecExtreme, { filtre: "iqr", dispersion: "mad" }).ecartes, 1);
});

test("1.2 filtre P5–P95 : les queues de distribution sont écartées", () => {
  const serie = Array.from({ length: 40 }, (_, i) => vente(3000 + i * 50, { id: `p${i}` }));
  const { ecartes } = ecarterExtremes(serie, "p5p95");
  assert.ok(ecartes >= 2 && ecartes <= 4, String(ecartes));
});

test("1.2 : trop peu de comparables pour filtrer, rien n'est retiré", () => {
  const peu = [vente(4000), vente(4100), vente(40000, { id: "x" })];
  assert.ok(peu.length < SEUIL_FILTRAGE);
  assert.equal(ecarterExtremes(peu, "iqr").ecartes, 0);
});

test("1.3 similarité : même nombre de pièces = poids plein, chaque pièce d'écart pénalise", () => {
  const c = (rooms: number | null) => vente(4000, { rooms });
  assert.equal(poidsSimilarite(c(3), { rooms: 3 }, 0.5, 0), 1);
  assert.equal(poidsSimilarite(c(5), { rooms: 3 }, 0.5, 0), 0.25);
  assert.equal(poidsSimilarite(c(null), { rooms: 3 }, 0.5, 0), 1, "pièces inconnues : pas de pénalité");
  assert.equal(poidsSimilarite(c(5), { rooms: 3 }, 1, 0), 1, "pénalité 1 = désactivée");
});

test("1.3 similarité : terrain d'une maison, rapport des surfaces à la puissance choisie", () => {
  const c = (landSurface: number | null) => vente(4000, { landSurface });
  assert.equal(poidsSimilarite(c(400), { landSurface: 400 }, 1, 1), 1);
  assert.equal(poidsSimilarite(c(200), { landSurface: 800 }, 1, 1), 0.25);
  assert.equal(poidsSimilarite(c(200), { landSurface: 800 }, 1, 0.5), 0.5);
  assert.equal(poidsSimilarite(c(200), { landSurface: 800 }, 1, 0), 1, "exposant 0 = désactivé");
  assert.equal(poidsSimilarite(c(null), { landSurface: 800 }, 1, 1), 1);
});

test("1.3 : la médiane penche vers les comparables du même nombre de pièces", () => {
  const ventes = [vente(3000, { id: "a", rooms: 2 }), vente(3100, { id: "b", rooms: 2 }), vente(5000, { id: "c", rooms: 4 }), vente(5100, { id: "d", rooms: 4 }), vente(5200, { id: "e", rooms: 4 })];
  assert.equal(computeReferencePrice(ventes, { penalitePiece: 1 }).pricePerSqm, 5000);
  assert.equal(computeReferencePrice(ventes, { penalitePiece: 0.3, cible: { rooms: 2 } }).pricePerSqm, 3100);
});

test("2.3 similarité de surface : rapport des surfaces à la puissance choisie", () => {
  const c = vente(4000, { surface: 40 });
  const regl = { exposantSurface: 1 };
  assert.equal(poidsSimilarite(c, { surface: 80 }, 1, 0, regl), 0.5);
  assert.equal(poidsSimilarite(c, { surface: 40 }, 1, 0, regl), 1);
  assert.equal(poidsSimilarite(c, { surface: 80 }, 1, 0, { exposantSurface: 0 }), 1, "exposant 0 = désactivé");
});

test("2.3 bonus : même section cadastrale (même commune) et même commune", () => {
  const c = vente(4000, { inseeCode: "77108", section: "AB" });
  const regl = { bonusSection: 2, bonusCommune: 1.5 };
  assert.equal(poidsSimilarite(c, { inseeCode: "77108", section: "AB" }, 1, 0, regl), 3);
  assert.equal(poidsSimilarite(c, { inseeCode: "77108", section: "ZZ" }, 1, 0, regl), 1.5);
  assert.equal(poidsSimilarite(c, { inseeCode: "93051", section: "AB" }, 1, 0, regl), 1, "section homonyme d'une autre commune : pas de bonus");
  assert.equal(poidsSimilarite(c, { inseeCode: "77108", section: null }, 1, 0, regl), 1.5);
});
