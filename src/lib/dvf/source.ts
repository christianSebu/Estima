import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseDvfTransactions, type DvfTransaction } from "@/lib/dvf/geodvf";
import { communesProches } from "@/lib/dvf/communes";

// Ventes DVF lues à la demande dans les fichiers geo-dvf par commune de
// data.gouv (remplace l'ancienne base de données).
const BASE = "https://files.data.gouv.fr/geo-dvf/latest/csv";
const CACHE_SECONDES = 7 * 24 * 3600; // republication semestrielle : une semaine suffit
const PARALLELE = 16;

export class DvfIndisponibleError extends Error {}

// Contenu CSV d'une commune pour une année, "" si elle n'a aucune vente (404).
export type LireFichier = (inseeCode: string, annee: number) => Promise<string>;

const departement = (insee: string) => insee.slice(0, insee.startsWith("97") ? 3 : 2);

async function telecharger(insee: string, annee: number): Promise<string> {
  const url = `${BASE}/${annee}/communes/${departement(insee)}/${insee}.csv`;
  let reponse: Response;
  try {
    // `next.revalidate` : cache de données de Next en production, ignoré hors Next (scripts).
    reponse = await fetch(url, { signal: AbortSignal.timeout(15_000), next: { revalidate: CACHE_SECONDES } } as RequestInit);
  } catch (e) {
    throw new DvfIndisponibleError(`DVF ${insee}/${annee} : ${e instanceof Error ? e.message : e}`);
  }
  if (reponse.status === 404) return "";
  if (!reponse.ok) throw new DvfIndisponibleError(`DVF ${insee}/${annee} : HTTP ${reponse.status}`);
  return reponse.text();
}

// Avec DVF_CACHE_DIR (scripts, backtest), chaque fichier est gardé sur disque.
export const lireFichierCommune: LireFichier = async (insee, annee) => {
  const dossier = process.env.DVF_CACHE_DIR;
  if (!dossier) return telecharger(insee, annee);
  const chemin = path.join(dossier, String(annee), `${insee}.csv`);
  try {
    return await readFile(chemin, "utf-8");
  } catch {
    const contenu = await telecharger(insee, annee);
    await mkdir(path.dirname(chemin), { recursive: true });
    await writeFile(chemin, contenu);
    return contenu;
  }
};

export async function ventesDesCommunes(codes: string[], annees: number[], lire: LireFichier = lireFichierCommune): Promise<DvfTransaction[]> {
  const fichiers = codes.flatMap((code) => annees.map((annee) => ({ code, annee })));
  const ventes: DvfTransaction[] = [];
  let suivant = 0;
  // Une erreur rejette l'ensemble : pas d'estimation sur des données partielles.
  await Promise.all(
    Array.from({ length: Math.min(PARALLELE, fichiers.length) }, async () => {
      while (suivant < fichiers.length) {
        const { code, annee } = fichiers[suivant++];
        ventes.push(...parseDvfTransactions(await lire(code, annee)));
      }
    })
  );
  return ventes;
}

export function ventesAutour(
  p: { latitude: number; longitude: number; rayonKm: number; annees: number[] },
  lire: LireFichier = lireFichierCommune
): Promise<DvfTransaction[]> {
  return ventesDesCommunes(communesProches(p.latitude, p.longitude, p.rayonKm), p.annees, lire);
}
