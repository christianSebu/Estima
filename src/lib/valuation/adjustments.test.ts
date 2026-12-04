import { test } from "node:test";
import assert from "node:assert/strict";
import { computeAdjustmentMultiplier, confianceAjustee, COEFFICIENTS_DPE, CONFIANCE_NEUF } from "./adjustments";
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

test("4.1 maisons : extérieur et parking ignorés (déjà dans le prix des maisons DVF)", () => {
  const r = computeAdjustmentMultiplier({ propertyType: "MAISON", hasOutdoor: true, hasParking: true });
  assert.deepEqual(r, { multiplier: 1, factors: [] });
  assert.equal(computeAdjustmentMultiplier({ propertyType: "APPARTEMENT", hasOutdoor: true }).multiplier, 1.05);
});

test("4.1 DPE : désactivé par défaut, sinon coefficient par classe (D = référence)", () => {
  assert.equal(computeAdjustmentMultiplier({ dpeClass: "G" }).multiplier, 1);
  const actif = { dpe: true };
  assert.equal(computeAdjustmentMultiplier({ dpeClass: "D" }, actif).multiplier, 1);
  assert.equal(computeAdjustmentMultiplier({ dpeClass: "a" }, actif).multiplier, 1 + COEFFICIENTS_DPE.A);
  assert.equal(computeAdjustmentMultiplier({ dpeClass: "G" }, actif).factors[0].factor, "dpe");
  assert.ok(COEFFICIENTS_DPE.G < COEFFICIENTS_DPE.E && COEFFICIENTS_DPE.E < 0 && COEFFICIENTS_DPE.A > 0);
  // Classe inconnue : aucun effet.
  assert.equal(computeAdjustmentMultiplier({ dpeClass: "Z" }, actif).multiplier, 1);
});

test("4.1 rez-de-chaussée : appartements seulement, désactivé par défaut", () => {
  const actif = { rezDeChaussee: true };
  assert.equal(computeAdjustmentMultiplier({ propertyType: "APPARTEMENT", floor: 0 }).multiplier, 1);
  assert.equal(computeAdjustmentMultiplier({ propertyType: "APPARTEMENT", floor: 0 }, actif).factors[0].factor, "groundFloor");
  assert.equal(computeAdjustmentMultiplier({ propertyType: "MAISON", floor: 0 }, actif).multiplier, 1);
  assert.equal(computeAdjustmentMultiplier({ propertyType: "APPARTEMENT", floor: 1 }, actif).multiplier, 1);
});

test("4.1 neuf : prix inchangé (DVF = ancien), confiance réduite", () => {
  assert.equal(computeAdjustmentMultiplier({ condition: PropertyCondition.NEUF }).multiplier, 1);
  assert.equal(confianceAjustee(0.8, PropertyCondition.NEUF), 0.8 * CONFIANCE_NEUF);
  assert.equal(confianceAjustee(0.8, PropertyCondition.BON_ETAT), 0.8);
});
