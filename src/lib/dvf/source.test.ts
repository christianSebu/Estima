import { test } from "node:test";
import assert from "node:assert/strict";
import { ventesDesCommunes, ventesAutour, DvfIndisponibleError, type LireFichier } from "./source";

const ENTETE =
  "id_mutation,date_mutation,nature_mutation,valeur_fonciere,code_commune,id_parcelle,type_local,surface_reelle_bati,nombre_pieces_principales,code_nature_culture,surface_terrain,longitude,latitude";
const fichier = (commune: string, annee: number) =>
  `${ENTETE}\n${annee}-${commune},${annee}-06-01,Vente,200000,${commune},${commune}000AB0001,Appartement,40,2,S,,2.545,48.8275`;

test("fusionne les communes et les années demandées", async () => {
  const appels: string[] = [];
  const lire: LireFichier = async (c, a) => (appels.push(`${c}/${a}`), fichier(c, a));
  const ventes = await ventesDesCommunes(["94079", "94017"], [2023, 2024], lire);
  assert.equal(appels.length, 4);
  assert.deepEqual(ventes.map((v) => v.id).sort(), ["2023-94017", "2023-94079", "2024-94017", "2024-94079"]);
});

test("404 (fichier vide) : zéro vente, pas d'erreur", async () => {
  assert.deepEqual(await ventesDesCommunes(["94079"], [2024], async () => ""), []);
});

test("une erreur de téléchargement fait échouer l'ensemble", async () => {
  const lire: LireFichier = async (c) => {
    if (c === "94017") throw new DvfIndisponibleError("HTTP 500");
    return fichier(c, 2024);
  };
  await assert.rejects(ventesDesCommunes(["94079", "94017"], [2024], lire), DvfIndisponibleError);
});

test("chaque vente porte l'id_mutation", async () => {
  const [v] = await ventesDesCommunes(["94079"], [2024], async (c: string, a: number) => fichier(c, a));
  assert.equal(v.id, "2024-94079");
});

test("ventesAutour lit les communes proches du point", async () => {
  const lues = new Set<string>();
  await ventesAutour({ latitude: 48.8275, longitude: 2.545, rayonKm: 2, annees: [2024] }, async (c: string) => (lues.add(c), ""));
  assert.ok(lues.has("94079") && lues.has("94017"));
});
