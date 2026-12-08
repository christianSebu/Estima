import "dotenv/config";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { parse } from "csv-parse/sync";
import { execSync } from "node:child_process";
import { downloadGeoDvfCsv, parseDvfTransactions, type DvfTransaction } from "@/lib/dvf/geodvf";
import { selectComparables, SELECTION_PAR_DEFAUT, type StrategieSelection } from "@/lib/valuation/comparables";
import { computeReferencePrice, cibleSimilarite, OPTIONS_PAR_DEFAUT, type FiltreExtremes, type MesureDispersion } from "@/lib/valuation/pricing";
import { VALUATION_METHODOLOGY } from "@/lib/valuation/valuate";
import { indicesPubliesAu, reindexer, REINDEXATION_PAR_DEFAUT } from "@/lib/market-index/reindexation";
import { mesurerParSegment, type Mesures, type ResultatBacktest } from "@/lib/valuation/backtest-metrics";

// Backtest « leave-one-out » (phase 0 des specs d'amélioration) : chaque
// vente tirée est valorisée comme si elle était inconnue — elle est exclue de
// ses comparables, et seules les ventes ANTÉRIEURES à sa date sont utilisées
// (pas de fuite temporelle). Échantillon reproductible : tri par md5(id + graine).
//
// Sans base de données : les ventes sont lues dans les fichiers geo-dvf. Les
// fichiers départementaux sont découpés une fois par commune dans
// DVF_CACHE_DIR (.dvf-cache par défaut), là où la production lit les
// fichiers communaux : même publication, même découpage que data.gouv.
//
// Usage : npm run backtest -- [--departement 77] [--propertyType APPARTEMENT]
//   [--limit 500] [--seed estima] [--from 2025-01-01] [--to 2026-01-01] [--baseline]
//   [--filtre aucun|iqr|p5p95] [--dispersion ecart-type|mad]
//   [--penalitePiece 0..1] [--exposantTerrain 0..] [--exposantSurface 0..]
//   [--bonusSection 1..] [--bonusCommune 1..] [--strategie commune|paliers]
//   [--cible 15] [--priorite fenetre|rayon] [--paliers 0.3,0.6,1] [--fenetres 12,24]
//   [--reindexation | --sans-reindexation]
//
// Les ventes DVF ne décrivent ni l'étage, ni l'extérieur, ni l'état : les
// ajustements (adjustments.ts) valent donc 1 ici ; le backtest mesure la
// sélection des comparables et le prix de référence.

function lireArgs() {
  const args = process.argv.slice(2);
  const valeur = (nom: string) => {
    const i = args.indexOf(`--${nom}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  return {
    departements: valeur("departement")?.split(",") ?? DEPARTEMENTS_IDF,
    propertyType: valeur("propertyType") ?? null,
    limit: Number(valeur("limit") ?? 500),
    seed: valeur("seed") ?? "estima",
    from: new Date(valeur("from") ?? "2025-01-01"),
    to: new Date(valeur("to") ?? "2026-01-01"),
    baseline: args.includes("--baseline"),
    reindexation: args.includes("--reindexation") || (REINDEXATION_PAR_DEFAUT && !args.includes("--sans-reindexation")),
    options: {
      filtre: (valeur("filtre") ?? OPTIONS_PAR_DEFAUT.filtre) as FiltreExtremes,
      dispersion: (valeur("dispersion") ?? OPTIONS_PAR_DEFAUT.dispersion) as MesureDispersion,
      penalitePiece: Number(valeur("penalitePiece") ?? OPTIONS_PAR_DEFAUT.penalitePiece),
      exposantTerrain: Number(valeur("exposantTerrain") ?? OPTIONS_PAR_DEFAUT.exposantTerrain),
      exposantSurface: Number(valeur("exposantSurface") ?? OPTIONS_PAR_DEFAUT.exposantSurface),
      bonusSection: Number(valeur("bonusSection") ?? OPTIONS_PAR_DEFAUT.bonusSection),
      bonusCommune: Number(valeur("bonusCommune") ?? OPTIONS_PAR_DEFAUT.bonusCommune),
    },
    selection: {
      strategie: (valeur("strategie") ?? SELECTION_PAR_DEFAUT.strategie) as StrategieSelection,
      paliers: {
        cible: Number(valeur("cible") ?? SELECTION_PAR_DEFAUT.paliers.cible),
        priorite: (valeur("priorite") ?? SELECTION_PAR_DEFAUT.paliers.priorite) as "fenetre" | "rayon",
        paliersKm: valeur("paliers")?.split(",").map(Number) ?? SELECTION_PAR_DEFAUT.paliers.paliersKm,
        fenetresMois: valeur("fenetres")?.split(",").map(Number) ?? SELECTION_PAR_DEFAUT.paliers.fenetresMois,
      },
    },
  };
}

const DEPARTEMENTS_IDF = ["75", "77", "78", "91", "92", "93", "94", "95"];
const CACHE = (process.env.DVF_CACHE_DIR ??= ".dvf-cache");

type Vente = {
  id: string;
  inseeCode: string;
  propertyType: "APPARTEMENT" | "MAISON";
  surface: number;
  price: number;
  transactionDate: Date;
  latitude: number;
  longitude: number;
  rooms: number | null;
  landSurface: number | null;
  section: string | null;
};

// Découpe le fichier d'un département en fichiers communaux dans le cache
// (format identique aux fichiers par commune de data.gouv) et renvoie ses ventes.
async function chargerDepartement(departement: string, annee: number): Promise<DvfTransaction[]> {
  const marque = path.join(CACHE, String(annee), `_departement-${departement}.ok`);
  const { csv } = await downloadGeoDvfCsv(departement, annee);
  if (!existsSync(marque)) {
    const [entete, ...lignes] = parse(csv, { raw: true, skip_empty_lines: true }) as unknown as { record: string[]; raw: string }[];
    const colonne = entete.record.indexOf("code_commune");
    const parCommune = new Map<string, string[]>();
    for (const { record, raw } of lignes) {
      const code = record[colonne];
      if (!parCommune.has(code)) parCommune.set(code, []);
      parCommune.get(code)!.push(raw.replace(/\r?\n$/, ""));
    }
    mkdirSync(path.dirname(marque), { recursive: true });
    for (const [code, contenu] of parCommune) {
      writeFileSync(path.join(CACHE, String(annee), `${code}.csv`), [entete.raw.replace(/\r?\n$/, ""), ...contenu].join("\n") + "\n");
    }
    writeFileSync(marque, "");
  }
  return parseDvfTransactions(csv);
}

const empreinte = (id: string, graine: string) => createHash("md5").update(id + graine).digest("hex");

async function tirerEchantillon(p: ReturnType<typeof lireArgs>): Promise<Vente[]> {
  // Années des ventes testées et des 36 mois qui les précèdent (comparables).
  const annees: number[] = [];
  for (let a = p.from.getUTCFullYear() - 3; a <= new Date(p.to.getTime() - 1).getUTCFullYear(); a++) annees.push(a);
  const candidates: DvfTransaction[] = [];
  for (const departement of p.departements) {
    for (const annee of annees) {
      try {
        const ventes = await chargerDepartement(departement, annee);
        candidates.push(...ventes);
      } catch (e) {
        console.error(`  ${departement}/${annee} ignoré : ${e instanceof Error ? e.message : e}`);
      }
    }
  }
  return candidates
    .filter((v) => (!p.propertyType || v.propertyType === p.propertyType) && v.transactionDate >= p.from && v.transactionDate < p.to)
    .map((v) => ({ v, cle: empreinte(v.id, p.seed) }))
    .sort((a, b) => (a.cle < b.cle ? -1 : 1))
    .slice(0, p.limit)
    .map(({ v }) => v);
}

type Reglages = Pick<ReturnType<typeof lireArgs>, "options" | "selection" | "reindexation">;

async function evaluer(v: Vente, { options, selection, reindexation }: Reglages): Promise<ResultatBacktest> {
  const { comparables: bruts } = await selectComparables({
    inseeCode: v.inseeCode,
    latitude: v.latitude,
    longitude: v.longitude,
    propertyType: v.propertyType,
    surface: v.surface,
    referenceDate: v.transactionDate,
    excludeId: v.id,
  }, selection);
  const comparables = reindexation
    ? reindexer(
        bruts,
        { inseeCode: v.inseeCode, propertyType: v.propertyType, referenceDate: v.transactionDate },
        indicesPubliesAu(v.transactionDate)
      ).comparables
    : bruts;
  const ref = computeReferencePrice(comparables, { ...options, cible: cibleSimilarite(v) });
  const prixM2Reel = v.price / v.surface;
  return {
    propertyType: v.propertyType,
    departement: v.inseeCode.slice(0, 2),
    comparables: ref.comparablesUsed,
    confiance: ref.confidenceScore,
    estimation: ref.pricePerSqm === null ? null : ref.pricePerSqm * v.surface,
    reel: v.price,
    dansFourchette: ref.range ? prixM2Reel >= ref.range.p25 && prixM2Reel <= ref.range.p75 : null,
  };
}

// Quelques valorisations en parallèle : assez pour aller vite, peu pour la base.
async function evaluerTout(ventes: Vente[], reglages: Reglages, parallele = 6): Promise<ResultatBacktest[]> {
  const resultats: ResultatBacktest[] = new Array(ventes.length);
  let suivant = 0;
  await Promise.all(
    Array.from({ length: parallele }, async () => {
      while (suivant < ventes.length) {
        const i = suivant++;
        resultats[i] = await evaluer(ventes[i], reglages);
        if ((i + 1) % 100 === 0) process.stderr.write(`  ${i + 1}/${ventes.length}\n`);
      }
    })
  );
  return resultats;
}

const pct = (x: number | null) => (x === null ? "—" : `${(x * 100).toFixed(1)} %`);

function ligne(nom: string, m: Mesures) {
  return {
    segment: nom,
    n: m.echantillon,
    MdAPE: pct(m.mdape),
    MAPE: pct(m.mape),
    biais: pct(m.biaisMedian),
    couverture: pct(m.couverture),
    echecs: pct(m.tauxEchec),
    "corr. confiance": m.correlationConfianceErreur === null ? "—" : m.correlationConfianceErreur.toFixed(3),
  };
}

async function main() {
  const params = lireArgs();
  const debut = Date.now();
  const ventes = await tirerEchantillon(params);
  if (ventes.length === 0) throw new Error("Aucune vente ne correspond à ces paramètres.");
  console.error(`Backtest de ${ventes.length} ventes (${params.from.toISOString().slice(0, 10)} → ${params.to.toISOString().slice(0, 10)})…`);

  console.error(`Variante : ${JSON.stringify({ ...params.options, ...params.selection, reindexation: params.reindexation })}`);
  const mesures = mesurerParSegment(await evaluerTout(ventes, params));
  const segments = [
    ligne("global", mesures.global),
    ...Object.entries(mesures.parType).map(([k, m]) => ligne(`type ${k}`, m)),
    ...Object.entries(mesures.parDepartement).map(([k, m]) => ligne(`dép. ${k}`, m)),
    ...Object.entries(mesures.parVolume).map(([k, m]) => ligne(`comparables ${k}`, m)),
    ...Object.entries(mesures.parConfiance).map(([k, m]) => ligne(`confiance ${k}`, m)),
  ];
  console.table(segments);

  const commit = execSync("git rev-parse --short HEAD").toString().trim();
  const sortie = {
    date: new Date().toISOString(),
    commit,
    methodologie: VALUATION_METHODOLOGY,
    params: { ...params, from: params.from.toISOString().slice(0, 10), to: params.to.toISOString().slice(0, 10) },
    dureeSecondes: Math.round((Date.now() - debut) / 1000),
    mesures,
  };
  mkdirSync("backtests", { recursive: true });
  const fichier = params.baseline ? "backtests/baseline.json" : `backtests/${sortie.date.replace(/[:.]/g, "-")}.json`;
  writeFileSync(fichier, JSON.stringify(sortie, null, 2) + "\n");
  console.error(`Résultat écrit dans ${fichier} (${sortie.dureeSecondes} s).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
