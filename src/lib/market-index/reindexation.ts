// Phase 3 — réindexation temporelle des comparables par les indices
// Notaires-INSEE des prix des logements anciens (base 100 = 2015).
// Données : indices.json, régénéré chaque trimestre par `npm run import:indices`
// (BDM INSEE, flux SDMX public sans jeton).
import donnees from "./indices.json";

export type Serie = { titre: string; valeurs: Record<string, number> };
export type Indices = Record<string, Serie>;
type TypeBien = "APPARTEMENT" | "MAISON";

// Désactivé tant que le backtest avec/sans n'a pas été mesuré (spec 3.3) :
// la base Neon d'Estima était hors quota à l'écriture de la phase.
export const REINDEXATION_PAR_DEFAUT = false;

// IDBANK des séries brutes (les CVS n'existent qu'au niveau national),
// titres vérifiés sur la BDM INSEE le 04/12/2026.
const S = (APPARTEMENT: string, MAISON: string) => ({ APPARTEMENT, MAISON });
const FRANCE_METRO = S("010567056", "010567060");
const FRANCE_HORS_MAYOTTE = S("010567116", "010567120");
const PROVINCE = S("010567062", "010567074");
const ILE_DE_FRANCE = S("010567076", "010567090");
const DEPARTEMENTS_IDF: Record<string, ReturnType<typeof S>> = {
  "75": S("010567012", ILE_DE_FRANCE.MAISON), // pas de série maisons pour Paris
  "77": S("010567014", "010567018"),
  "78": S("010567020", "010567024"),
  "91": S("010567026", "010567030"),
  "92": S("010567032", "010567036"),
  "93": S("010567038", "010567042"),
  "94": S("010567044", "010567048"),
  "95": S("010567050", "010567054"),
};
// Seules régions de province publiées ; les autres départements prennent « Province ».
const REGIONS = [
  { departements: ["02", "59", "60", "62", "80"], series: S("010567122", "010567126") }, // Hauts-de-France
  {
    departements: ["01", "03", "07", "15", "26", "38", "42", "43", "63", "69", "73", "74"],
    series: S("010567128", "010567132"), // Auvergne-Rhône-Alpes
  },
  { departements: ["04", "05", "06", "13", "83", "84"], series: S("010567110", "010567114") }, // PACA
];

export const TOUTES_LES_SERIES = [
  ...new Set(
    [FRANCE_METRO, FRANCE_HORS_MAYOTTE, PROVINCE, ILE_DE_FRANCE, ...Object.values(DEPARTEMENTS_IDF), ...REGIONS.map((r) => r.series)].flatMap(
      (s) => [s.APPARTEMENT, s.MAISON]
    )
  ),
];

// Séries applicables à une commune, de la zone la plus fine à la plus large.
export function seriesCandidates(inseeCode: string, type: TypeBien): string[] {
  const dep = inseeCode.slice(0, 2);
  if (dep === "97") return [FRANCE_HORS_MAYOTTE[type]];
  const fine = DEPARTEMENTS_IDF[dep] ?? REGIONS.find((r) => r.departements.includes(dep))?.series;
  const large = dep in DEPARTEMENTS_IDF ? ILE_DE_FRANCE : PROVINCE;
  return [...new Set([fine?.[type], large[type], FRANCE_METRO[type]].filter((s): s is string => !!s))];
}

export function trimestre(date: Date): string {
  return `${date.getUTCFullYear()}-Q${Math.floor(date.getUTCMonth() / 3) + 1}`;
}

// Indice du trimestre, ou le dernier publié avant lui ("AAAA-Qn" se trie comme du texte).
function indiceAu(serie: Serie, t: string): { trimestre: string; valeur: number } | null {
  const connu = Object.keys(serie.valeurs)
    .filter((k) => k <= t)
    .sort()
    .at(-1);
  return connu ? { trimestre: connu, valeur: serie.valeurs[connu] } : null;
}

export function facteurReindexation(serie: Serie, dateVente: Date, dateReference: Date): number | null {
  const vente = indiceAu(serie, trimestre(dateVente));
  const reference = indiceAu(serie, trimestre(dateReference));
  return vente && reference ? reference.valeur / vente.valeur : null;
}

export interface TraceReindexation {
  serie: string;
  titre: string;
  trimestreReference: string;
  facteurMin: number;
  facteurMax: number;
}

// Ramène le prix de chaque comparable à la date de valorisation. Une vente
// hors série (antérieure à son début) garde son prix.
export function reindexer<C extends { pricePerSqm: number; price: number; transactionDate: Date }>(
  comparables: C[],
  bien: { inseeCode: string; propertyType: TypeBien; referenceDate: Date },
  indices: Indices = donnees.series
): { comparables: C[]; trace: TraceReindexation | null } {
  const id = seriesCandidates(bien.inseeCode, bien.propertyType).find((s) => indices[s]);
  if (!id) return { comparables, trace: null };
  const serie = indices[id];
  const facteurs = comparables.map((c) => facteurReindexation(serie, c.transactionDate, bien.referenceDate) ?? 1);
  return {
    comparables: comparables.map((c, i) => ({ ...c, pricePerSqm: c.pricePerSqm * facteurs[i], price: c.price * facteurs[i] })),
    trace: {
      serie: id,
      titre: serie.titre,
      trimestreReference: indiceAu(serie, trimestre(bien.referenceDate))?.trimestre ?? "",
      facteurMin: Math.min(...facteurs),
      facteurMax: Math.max(...facteurs),
    },
  };
}

// L'INSEE publie le trimestre T environ deux mois après sa fin : à une date
// donnée, le dernier connu est celui d'il y a ~5 mois. Le backtest s'en sert
// pour ne pas utiliser d'indice publié après la vente testée.
const DELAI_PUBLICATION_MOIS = 5;
export function indicesPubliesAu(date: Date, indices: Indices = donnees.series): Indices {
  const limite = new Date(date);
  limite.setUTCMonth(limite.getUTCMonth() - DELAI_PUBLICATION_MOIS);
  const t = trimestre(limite);
  return Object.fromEntries(
    Object.entries(indices).map(([id, s]) => [
      id,
      { titre: s.titre, valeurs: Object.fromEntries(Object.entries(s.valeurs).filter(([k]) => k <= t)) },
    ])
  );
}
