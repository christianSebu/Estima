import { test } from "node:test";
import assert from "node:assert/strict";
import { recencyWeight, haversineKm } from "./comparables";

const jour = (a: number, m: number, j = 1) => new Date(Date.UTC(a, m, j));

test("récence : poids plein jusqu'à 12 mois, plancher 0,3 à 24 mois", () => {
  const ref = jour(2025, 11);
  assert.equal(recencyWeight(jour(2025, 5), ref), 1);
  assert.equal(recencyWeight(jour(2024, 11), ref), 1);
  assert.ok(Math.abs(recencyWeight(jour(2023, 11), ref) - 0.3) < 1e-9);
  const milieu = recencyWeight(jour(2024, 5), ref);
  assert.ok(Math.abs(milieu - 0.65) < 1e-9, String(milieu));
});

test("distance : Paris (Notre-Dame) – Versailles ≈ 17 km", () => {
  const d = haversineKm(48.853, 2.3499, 48.8049, 2.1204);
  assert.ok(d > 16 && d < 19, String(d));
  assert.equal(haversineKm(48.85, 2.35, 48.85, 2.35), 0);
});

import { choisirParPaliers } from "./comparables";

// Ventes candidates : distance (km) et ancienneté (mois avant la référence).
const ref = jour(2025, 11, 15);
const candidat = (id: string, distanceKm: number, moisAvant: number) => ({
  id,
  distanceKm,
  transactionDate: new Date(Date.UTC(2025, 11 - moisAvant, 15)),
});
const reglage = { paliersKm: [0.3, 0.6, 1, 2], fenetresMois: [12, 24], cible: 3, priorite: "fenetre" as const };

test("2.1 paliers : le plus petit rayon qui atteint la cible, communes confondues", () => {
  const ventes = [candidat("a", 0.1, 2), candidat("b", 0.2, 3), candidat("c", 0.5, 1), candidat("d", 0.55, 4), candidat("e", 1.5, 1)];
  const r = choisirParPaliers(ventes, ref, reglage);
  assert.deepEqual([r.rayonKm, r.fenetreMois, r.cibleAtteinte], [0.6, 12, true]);
  assert.deepEqual(r.retenus.map((v) => v.id), ["a", "b", "c", "d"]);
});

test("2.2 fenêtre : 12 mois si le volume suffit, sinon repli à 24 mois avant d'élargir le rayon", () => {
  const ventes = [candidat("a", 0.1, 2), candidat("b", 0.2, 15), candidat("c", 0.25, 20), candidat("d", 1.5, 3), candidat("e", 1.6, 4)];
  const r = choisirParPaliers(ventes, ref, reglage);
  assert.deepEqual([r.rayonKm, r.fenetreMois], [0.3, 24]);
});

test("2.1 priorité au rayon : on élargit d'abord le rayon sur 12 mois", () => {
  const ventes = [candidat("a", 0.1, 2), candidat("b", 0.2, 15), candidat("c", 0.25, 20), candidat("d", 1.5, 3), candidat("e", 1.6, 4)];
  const r = choisirParPaliers(ventes, ref, { ...reglage, priorite: "rayon" });
  assert.deepEqual([r.rayonKm, r.fenetreMois], [2, 12]);
});

test("volume faible : cible jamais atteinte, on garde tout dans le plus grand rayon et la plus longue fenêtre", () => {
  const ventes = [candidat("a", 0.1, 2), candidat("b", 1.9, 23), candidat("c", 3, 1), candidat("d", 0.4, 30)];
  const r = choisirParPaliers(ventes, ref, reglage);
  assert.equal(r.cibleAtteinte, false);
  assert.deepEqual([r.rayonKm, r.fenetreMois], [2, 24]);
  assert.deepEqual(r.retenus.map((v) => v.id), ["a", "b"]);
});

test("volume élevé : le premier palier suffit, les ventes plus lointaines sont ignorées", () => {
  const ventes = Array.from({ length: 10 }, (_, i) => candidat(`p${i}`, ((i + 1) * 5) / 100, 1));
  const r = choisirParPaliers(ventes, ref, reglage);
  assert.deepEqual([r.rayonKm, r.retenus.length], [0.3, 6]);
});

import { anneesUtiles, selectComparables, RAYON_MAX_KM, SELECTION_PAR_DEFAUT } from "./comparables";
import type { LireFichier } from "@/lib/dvf/source";

test("anneesUtiles : vente du 15/02/2025, fenêtre 36 mois → 2022 à 2025", () => {
  assert.deepEqual(anneesUtiles(new Date(Date.UTC(2025, 1, 15)), 36, [2021, 2022, 2023, 2024, 2025]), [2022, 2023, 2024, 2025]);
});

test("anneesUtiles : années non publiées ignorées", () => {
  assert.deepEqual(anneesUtiles(new Date(Date.UTC(2026, 11, 8)), 12, [2023, 2024, 2025]), [2025]);
});

test("aucun palier au-delà de RAYON_MAX_KM", () => {
  assert.ok(SELECTION_PAR_DEFAUT.paliers.paliersKm.every((r) => r <= RAYON_MAX_KM));
});

test("selectComparables lit la source et exclut la vente testée", async () => {
  const entete =
    "id_mutation,date_mutation,nature_mutation,valeur_fonciere,code_commune,id_parcelle,type_local,surface_reelle_bati,nombre_pieces_principales,code_nature_culture,surface_terrain,longitude,latitude";
  // 25 appartements de 40 m² autour du point, dans la commune 94079 uniquement.
  const lire: LireFichier = async (commune, annee) =>
    commune !== "94079" || annee !== 2025
      ? ""
      : [entete, ...Array.from({ length: 25 }, (_, i) => `v${i},2025-0${1 + (i % 9)}-10,Vente,${200000 + i * 1000},94079,94079000AB0001,Appartement,40,2,S,,2.545,${48.8275 + i / 100000}`)].join("\n");
  const s = await selectComparables(
    { inseeCode: "94079", latitude: 48.8275, longitude: 2.545, propertyType: "APPARTEMENT", surface: 40, referenceDate: new Date(Date.UTC(2025, 11, 1)), excludeId: "v3", annees: [2025], lire },
  );
  assert.equal(s.comparables.length, 24);
  assert.ok(!s.comparables.some((c) => c.id === "v3"));
  assert.equal(s.rayonKm, 0.3);
});

test("rayon maximal 20 km : dernier palier atteint en zone rurale (backtest Lozère)", () => {
  assert.equal(RAYON_MAX_KM, 20);
  assert.equal(SELECTION_PAR_DEFAUT.paliers.paliersKm.at(-1), 20);
});
