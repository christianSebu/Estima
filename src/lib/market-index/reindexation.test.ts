import { test } from "node:test";
import assert from "node:assert/strict";
import { facteurReindexation, indicesPubliesAu, reindexer, seriesCandidates, trimestre, type Indices } from "./reindexation";

const INDICES: Indices = {
  "010567014": { titre: "Seine-et-Marne - Appartements", valeurs: { "2024-Q1": 100, "2024-Q2": 102, "2025-Q1": 110 } },
  "010567090": { titre: "Île-de-France : Maisons", valeurs: { "2024-Q1": 100, "2025-Q1": 90 } },
};

test("trimestre civil d'une date (UTC)", () => {
  assert.equal(trimestre(new Date(Date.UTC(2025, 0, 1))), "2025-Q1");
  assert.equal(trimestre(new Date(Date.UTC(2025, 8, 30))), "2025-Q3");
  assert.equal(trimestre(new Date(Date.UTC(2025, 11, 31))), "2025-Q4");
});

test("facteur = indice(date de valorisation) / indice(date de vente)", () => {
  const serie = INDICES["010567014"];
  assert.equal(facteurReindexation(serie, new Date(Date.UTC(2024, 1, 10)), new Date(Date.UTC(2025, 2, 1))), 1.1);
});

test("trimestre non publié : dernier indice connu, des deux côtés", () => {
  const serie = INDICES["010567014"];
  // 2024-Q3 et 2026-Q2 absents : 2024-Q2 (102) et 2025-Q1 (110) sont utilisés.
  assert.equal(facteurReindexation(serie, new Date(Date.UTC(2024, 7, 1)), new Date(Date.UTC(2026, 4, 1))), 110 / 102);
});

test("vente antérieure au début de la série : pas de facteur", () => {
  assert.equal(facteurReindexation(INDICES["010567014"], new Date(Date.UTC(2023, 5, 1)), new Date(Date.UTC(2025, 0, 1))), null);
});

test("zone la plus fine d'abord, puis zones plus larges", () => {
  assert.deepEqual(seriesCandidates("77108", "APPARTEMENT"), ["010567014", "010567076", "010567056"]);
  // Pas de série maisons pour Paris : Île-de-France.
  assert.deepEqual(seriesCandidates("75112", "MAISON"), ["010567090", "010567060"]);
  assert.deepEqual(seriesCandidates("69123", "MAISON"), ["010567132", "010567074", "010567060"]);
  assert.deepEqual(seriesCandidates("2A004", "APPARTEMENT"), ["010567062", "010567056"]);
  assert.deepEqual(seriesCandidates("97411", "MAISON"), ["010567120"]);
});

const vente = (pricePerSqm: number, mois: number) => ({
  pricePerSqm,
  price: pricePerSqm * 50,
  transactionDate: new Date(Date.UTC(2024, mois, 15)),
});

test("réindexe prix et prix/m² des comparables, trace la série et les facteurs", () => {
  const { comparables, trace } = reindexer(
    [vente(4000, 1), vente(5000, 4)],
    { inseeCode: "77108", propertyType: "APPARTEMENT", referenceDate: new Date(Date.UTC(2025, 1, 1)) },
    INDICES
  );
  assert.deepEqual(comparables.map((c) => Math.round(c.pricePerSqm)), [4400, Math.round((5000 * 110) / 102)]);
  assert.equal(Math.round(comparables[0].price), 4400 * 50);
  assert.deepEqual(trace, { serie: "010567014", titre: "Seine-et-Marne - Appartements", trimestreReference: "2025-Q1", facteurMin: 110 / 102, facteurMax: 1.1 });
});

test("série absente : comparables inchangés, aucune trace", () => {
  const ventes = [vente(4000, 1)];
  const r = reindexer(ventes, { inseeCode: "13055", propertyType: "MAISON", referenceDate: new Date() }, INDICES);
  assert.equal(r.comparables, ventes);
  assert.equal(r.trace, null);
});

test("série de repli utilisée si la zone fine manque (Paris maison → Île-de-France)", () => {
  const r = reindexer([vente(8000, 1)], { inseeCode: "75112", propertyType: "MAISON", referenceDate: new Date(Date.UTC(2025, 0, 2)) }, INDICES);
  assert.equal(r.trace?.serie, "010567090");
  assert.equal(r.comparables[0].pricePerSqm, 7200);
});

test("backtest : seuls les trimestres déjà publiés à la date sont connus (≈ 5 mois de délai)", () => {
  const serie = { titre: "x", valeurs: { "2025-Q2": 1, "2025-Q3": 2 } };
  // Le T3 paraît fin novembre : connu le 4 décembre, pas le 15 octobre.
  assert.deepEqual(Object.keys(indicesPubliesAu(new Date(Date.UTC(2025, 11, 4)), { s: serie }).s.valeurs), ["2025-Q2", "2025-Q3"]);
  assert.deepEqual(Object.keys(indicesPubliesAu(new Date(Date.UTC(2025, 9, 15)), { s: serie }).s.valeurs), ["2025-Q2"]);
});
