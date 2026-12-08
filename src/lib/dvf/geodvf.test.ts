import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDvfTransactions, PRIX_MINIMUM, SURFACE_MINIMUM } from "./geodvf";

const ENTETE =
  "id_mutation,date_mutation,nature_mutation,valeur_fonciere,code_commune,id_parcelle,type_local,surface_reelle_bati,nombre_pieces_principales,code_nature_culture,surface_terrain,longitude,latitude";

// Une ligne geo-dvf réduite aux colonnes lues par l'import.
function ligne(o: {
  id: string;
  prix?: number;
  type?: string;
  surface?: number | "";
  pieces?: number | "";
  parcelle?: string;
  culture?: string;
  terrain?: number | "";
  nature?: string;
}) {
  return [
    o.id,
    "2025-03-14",
    o.nature ?? "Vente",
    o.prix ?? 250000,
    "77108",
    o.parcelle ?? "77108000AB0012",
    o.type ?? "",
    o.surface ?? "",
    o.pieces ?? "",
    o.culture ?? "S",
    o.terrain ?? "",
    "2.59",
    "48.88",
  ].join(",");
}

const csv = (...lignes: string[]) => [ENTETE, ...lignes].join("\n");

test("vente simple d'un appartement : retenue, avec le nombre de pièces, sans terrain", () => {
  const [t] = parseDvfTransactions(csv(ligne({ id: "m1", type: "Appartement", surface: 50, pieces: 2, terrain: 400 })));
  assert.equal(t.id, "m1");
  assert.equal(t.propertyType, "APPARTEMENT");
  assert.equal(t.pricePerSqm, 5000);
  assert.equal(t.rooms, 2);
  assert.equal(t.landSurface, null);
  assert.equal(t.section, "AB");
});

test("1.1 : une mutation avec un local commercial est écartée", () => {
  const r = parseDvfTransactions(
    csv(
      ligne({ id: "m1", type: "Appartement", surface: 85, pieces: 3 }),
      ligne({ id: "m1", type: "Local industriel. commercial ou assimilé", surface: 12 })
    )
  );
  assert.deepEqual(r, []);
});

test("1.1 : les dépendances (cave, garage) et parcelles nues n'écartent pas la vente", () => {
  const r = parseDvfTransactions(
    csv(
      ligne({ id: "m1", type: "Appartement", surface: 60, pieces: 3 }),
      ligne({ id: "m1", type: "Dépendance" }),
      ligne({ id: "m1", type: "", parcelle: "77108000AB0099", terrain: 30 })
    )
  );
  assert.equal(r.length, 1);
});

test("1.1 : deux logements dans une même mutation restent écartés (prix non attribuable)", () => {
  const r = parseDvfTransactions(
    csv(ligne({ id: "m1", type: "Appartement", surface: 40 }), ligne({ id: "m1", type: "Appartement", surface: 45 }))
  );
  assert.deepEqual(r, []);
});

test("1.2 : planchers de prix et de surface", () => {
  const r = parseDvfTransactions(
    csv(
      ligne({ id: "m1", type: "Appartement", surface: 50, prix: 1 }),
      ligne({ id: "m2", type: "Appartement", surface: SURFACE_MINIMUM - 1 }),
      ligne({ id: "m3", type: "Appartement", surface: SURFACE_MINIMUM, prix: PRIX_MINIMUM }),
      ligne({ id: "m4", type: "Appartement", surface: 50, nature: "Echange" })
    )
  );
  assert.deepEqual(r.map((t) => t.price), [PRIX_MINIMUM]);
});

test("1.3 : terrain d'une maison = somme des parcelles distinctes de la mutation", () => {
  const [t] = parseDvfTransactions(
    csv(
      // La parcelle bâtie apparaît une fois par local : comptée une seule fois.
      ligne({ id: "m1", type: "Maison", surface: 110, pieces: 5, parcelle: "77108000AB0012", terrain: 333 }),
      ligne({ id: "m1", type: "Dépendance", parcelle: "77108000AB0012", terrain: 333 }),
      ligne({ id: "m1", type: "", parcelle: "77108000AB0013", terrain: 38 }),
      ligne({ id: "m1", type: "", parcelle: "77108000AB0013", culture: "J", terrain: 7 })
    )
  );
  assert.equal(t.propertyType, "MAISON");
  assert.equal(t.rooms, 5);
  assert.equal(t.landSurface, 378);
});

test("1.3 : pièces et terrain absents restent inconnus (null), jamais 0", () => {
  const [t] = parseDvfTransactions(csv(ligne({ id: "m1", type: "Maison", surface: 90, pieces: "", terrain: "" })));
  assert.equal(t.rooms, null);
  assert.equal(t.landSurface, null);
});

test("fichier vide (commune sans vente, 404) : aucune vente", () => {
  assert.deepEqual(parseDvfTransactions(""), []);
});
