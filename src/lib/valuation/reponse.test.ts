import { test } from "node:test";
import assert from "node:assert/strict";
import { construireReponse } from "./reponse";

const geo = { label: "1 Place de l'Hôtel de Ville 75004 Paris", latitude: 48.8566, longitude: 2.3522, inseeCode: "75104", postalCode: "75004", city: "Paris", score: 0.9 };
const input = { address: "1 place de l'Hôtel de Ville 75004 Paris", propertyType: "APPARTEMENT" as const, surface: 45, rooms: 2, floor: 0, hasParking: true, condition: "BON_ETAT" as const, dpeClass: "D", sourceApp: "patrimo", externalRef: "abc" };
const calcul = { estimatedValue: 450000, pricePerSqm: 10000, confidenceScore: 0.8, comparablesUsed: 20, methodology: "v5" };

test("la réponse contient les champs du contrat API", () => {
  const r = construireReponse(geo, input, calcul, new Date(Date.UTC(2026, 11, 8)));
  for (const k of ["estimatedValue", "pricePerSqm", "confidenceScore", "comparablesUsed", "computedAt"]) assert.ok(k in r.valuation, k);
  assert.equal(JSON.parse(JSON.stringify(r)).valuation.computedAt, "2026-12-08T00:00:00.000Z");
});

test("le bien reprend l'adresse géocodée et les caractéristiques, champs absents à null", () => {
  const { property } = construireReponse(geo, input, calcul, new Date());
  assert.equal(property.address, geo.label);
  assert.equal(property.inseeCode, "75104");
  assert.equal(property.hasElevator, null);
  assert.equal(property.externalRef, "abc");
});
