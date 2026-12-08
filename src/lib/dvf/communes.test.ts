import { test } from "node:test";
import assert from "node:assert/strict";
import { communesProches } from "./communes";

test("Versailles : la commune du point et ses voisines à 2 km", () => {
  const c = communesProches(48.8049, 2.1204, 2);
  assert.equal(c[0], "78646");
  assert.ok(c.includes("78158")); // Le Chesnay-Rocquencourt, limitrophe
});

test("Paris : arrondissements, jamais la commune 75056", () => {
  const c = communesProches(48.859, 2.38, 1); // 11e
  assert.ok(c.includes("75111"));
  assert.ok(!c.includes("75056"));
});

test("plafond : au plus `max` communes, les plus proches d'abord", () => {
  assert.equal(communesProches(48.8566, 2.3522, 10, 5).length, 5);
});

test("point en mer : aucune commune", () => {
  assert.deepEqual(communesProches(45.0, -5.0, 2), []);
});
