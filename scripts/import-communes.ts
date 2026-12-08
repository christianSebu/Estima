// Génère src/lib/dvf/communes.json : centre et rayon équivalent de chaque
// commune (geo.api.gouv.fr, sans jeton), pour trouver les fichiers DVF à
// lire autour d'un bien. Paris, Lyon et Marseille sont remplacées par leurs
// arrondissements, qui ont chacun leur fichier DVF. À relancer une fois par
// an (fusions de communes au 1er janvier), puis commit.
import { writeFileSync } from "node:fs";

type Commune = { code: string; centre?: { coordinates: [number, number] }; surface?: number };
const API = "https://geo.api.gouv.fr/communes?fields=code,centre,surface&format=json";
const VILLES_A_ARRONDISSEMENTS = new Set(["75056", "69123", "13055"]);

async function lire(url: string): Promise<Commune[]> {
  const reponse = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!reponse.ok) throw new Error(`${url} : HTTP ${reponse.status}`);
  return reponse.json();
}

async function main() {
  const communes = [...(await lire(API)), ...(await lire(`${API}&type=arrondissement-municipal`))];
  const lignes = communes
    .filter((c) => !VILLES_A_ARRONDISSEMENTS.has(c.code) && c.centre && c.surface)
    .map((c) => {
      const [longitude, latitude] = c.centre!.coordinates;
      // surface en hectares → rayon du disque de même aire, en km.
      const rayonKm = Math.sqrt(c.surface! / 100 / Math.PI);
      return [c.code, +latitude.toFixed(4), +longitude.toFixed(4), +rayonKm.toFixed(2)];
    })
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  writeFileSync("src/lib/dvf/communes.json", JSON.stringify(lignes) + "\n");
  console.error(`${lignes.length} communes écrites.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
