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
