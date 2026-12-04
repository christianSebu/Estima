// Phase 3.2 — importe les indices Notaires-INSEE des prix des logements
// anciens dans src/lib/market-index/indices.json. Idempotent : réécrit le
// fichier entier. À relancer à chaque publication trimestrielle, puis commit.
// Source : flux SDMX public de la BDM INSEE (aucun jeton).
import { writeFileSync } from "node:fs";
import { TOUTES_LES_SERIES, type Indices } from "@/lib/market-index/reindexation";

const BDM = "https://www.bdm.insee.fr/series/sdmx/data/SERIES_BDM";
const DEBUT = "2014-Q1"; // DVF commence en 2014 ; marge pour les plus vieilles ventes

async function lireSerie(idbank: string) {
  const reponse = await fetch(`${BDM}/${idbank}?startPeriod=${DEBUT}`, { signal: AbortSignal.timeout(30_000) });
  if (!reponse.ok) throw new Error(`${idbank} : HTTP ${reponse.status}`);
  const xml = await reponse.text();
  const titre = xml.match(/TITLE_FR="([^"]*)"/)?.[1];
  if (!titre?.startsWith("Indice des prix des logements anciens")) throw new Error(`${idbank} : série inattendue (${titre})`);
  const valeurs: Record<string, number> = {};
  for (const [, periode, valeur] of xml.matchAll(/<Obs TIME_PERIOD="(\d{4}-Q[1-4])" OBS_VALUE="([\d.]+)"/g)) {
    valeurs[periode] = Number(valeur);
  }
  if (Object.keys(valeurs).length === 0) throw new Error(`${idbank} : aucune observation`);
  return { titre: titre.replace("Indice des prix des logements anciens - ", "").replace(/ - Base 100.*$/, ""), valeurs };
}

async function main() {
  const series: Indices = {};
  for (const idbank of [...TOUTES_LES_SERIES].sort()) {
    series[idbank] = await lireSerie(idbank);
    const trimestres = Object.keys(series[idbank].valeurs).sort();
    console.log(`${idbank}  ${series[idbank].titre}  ${trimestres[0]} → ${trimestres.at(-1)}`);
  }
  const fichier = { source: BDM, importeLe: new Date().toISOString().slice(0, 10), series };
  writeFileSync("src/lib/market-index/indices.json", JSON.stringify(fichier, null, 1) + "\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
