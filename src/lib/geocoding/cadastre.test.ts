import { test } from "node:test";
import assert from "node:assert/strict";
import { sectionDepuisIdu } from "./cadastre";

test("section cadastrale lue dans l'identifiant de parcelle (14 caractères, comme DVF)", () => {
  assert.equal(sectionDepuisIdu("77108000AV0527"), "AV");
  assert.equal(sectionDepuisIdu("751120000A0012"), "0A");
  assert.equal(sectionDepuisIdu("77108AV0527"), null);
  assert.equal(sectionDepuisIdu(undefined), null);
});
