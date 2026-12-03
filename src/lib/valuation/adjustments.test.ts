import { test } from "node:test";
import assert from "node:assert/strict";
import { computeAdjustmentMultiplier } from "./adjustments";
import { PropertyCondition } from "@/generated/prisma/enums";

test("aucune caractéristique : multiplicateur 1, aucun facteur", () => {
  assert.deepEqual(computeAdjustmentMultiplier({}), { multiplier: 1, factors: [] });
});

test("étage élevé : +2 % avec ascenseur, −4 % sans ; seuil au 4e étage", () => {
  assert.equal(computeAdjustmentMultiplier({ floor: 4, hasElevator: true }).multiplier, 1.02);
  assert.equal(computeAdjustmentMultiplier({ floor: 5, hasElevator: false }).multiplier, 0.96);
  assert.equal(computeAdjustmentMultiplier({ floor: 3, hasElevator: false }).multiplier, 1);
});

test("les facteurs se multiplient, ils ne s'additionnent pas", () => {
  const r = computeAdjustmentMultiplier({ hasOutdoor: true, hasParking: true, condition: PropertyCondition.A_RENOVER });
  assert.equal(r.factors.length, 3);
  assert.ok(Math.abs(r.multiplier - 1.05 * 1.035 * 0.875) < 1e-12);
});

test("rez-de-chaussée et DPE : aujourd'hui sans effet (constats phase 4)", () => {
  assert.equal(computeAdjustmentMultiplier({ floor: 0, hasElevator: false }).multiplier, 1);
});
