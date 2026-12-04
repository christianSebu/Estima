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

test("distance : Paris (Notre-Dame) – Chelles ≈ 18 km", () => {
  const d = haversineKm(48.853, 2.3499, 48.8787, 2.5906);
  assert.ok(d > 17 && d < 19, String(d));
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
