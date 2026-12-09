import { PropertyType } from "@/lib/types";
import { haversineKm } from "@/lib/geo";
import { ventesAutour, ventesDesCommunes, type LireFichier } from "@/lib/dvf/source";
import { availableDvfYears, type DvfTransaction } from "@/lib/dvf/geodvf";

export { haversineKm };

const COMPARABLE_WINDOW_MONTHS = 24;
const RECENCY_THRESHOLD_MONTHS = 12;
const RECENCY_FLOOR_WEIGHT = 0.3;
const SURFACE_TOLERANCE = 0.2;
const MIN_COMPARABLES = 5;
// L'API commune de l'Etat n'expose plus d'adjacence administrative
// (champ "limitrophes" retiré de geo.api.gouv.fr) — on élargit donc par
// rayon géographique croissant plutôt que par vraie commune limitrophe,
// en s'appuyant sur les lat/lon déjà en cache DVF.
// Rayon maximal de recherche : au-delà, trop de fichiers communaux à lire
// pour tenir le délai des clients. 20 km (backtest du 08/12/2026,
// docs/backtest.md) : sans effet en Île-de-France, nettement mieux à la campagne.
export const RAYON_MAX_KM = 20;
const WIDEN_RADII_KM = [3, 5, 8, 12, 20].filter((r) => r <= RAYON_MAX_KM);

export interface ComparableSelectionInput {
  inseeCode: string;
  latitude: number;
  longitude: number;
  propertyType: PropertyType;
  surface: number;
  referenceDate?: Date;
  // Backtest (phase 0) : vente testée, à écarter de ses propres comparables.
  excludeId?: string;
  // Années de fichiers DVF à lire (défaut : celles qui recoupent la fenêtre).
  annees?: number[];
  // Lecture des fichiers (tests, backtest) ; défaut : data.gouv.
  lire?: LireFichier;
}

// Méthode de sélection (phase 2) : « commune » = ancienne méthode (toute la
// commune, élargie par rayon sous 5 ventes) ; « paliers » = rayon serré
// toutes communes confondues, élargi par paliers (choisirParPaliers).
export type StrategieSelection = "commune" | "paliers";
export interface OptionsSelection {
  strategie?: StrategieSelection;
  paliers?: Partial<ReglagePaliers>;
}
// Choix retenus au backtest (docs/backtest.md, phase 2) : paliers plutôt que
// commune (MdAPE −0,8 à −1,0 pt sur trois échantillons), cible de 20
// comparables (meilleur équilibre erreur / couverture), fenêtre élargie avant
// le rayon (meilleur que l'inverse pour toutes les cibles essayées).
export const SELECTION_PAR_DEFAUT: { strategie: StrategieSelection; paliers: ReglagePaliers } = {
  strategie: "paliers",
  paliers: { paliersKm: [0.3, 0.6, 1, 2, 3, 5, 8, 12, 20].filter((r) => r <= RAYON_MAX_KM), fenetresMois: [12, 24, 36], cible: 20, priorite: "fenetre" },
};

export interface Selection {
  comparables: Comparable[];
  strategie: StrategieSelection;
  rayonKm: number | null; // rayon retenu (paliers), ou rayon d'élargissement (commune), null si toute la commune
  fenetreMois: number;
}

export interface Comparable {
  id: string;
  inseeCode: string;
  price: number;
  surface: number;
  pricePerSqm: number;
  transactionDate: Date;
  distanceKm: number;
  recencyWeight: number;
  rooms: number | null;
  landSurface: number | null;
  section: string | null;
}

function monthsBetween(from: Date, to: Date): number {
  return (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
}

// Poids plein jusqu'à 12 mois, dégressif linéairement jusqu'à un plancher
// de 0.3 à 24 mois (bornes de la spec §4, point 2 — valeurs à affiner lors
// du calibrage sur des biens réels, ticket #12).
export function recencyWeight(transactionDate: Date, referenceDate: Date): number {
  const monthsAgo = monthsBetween(transactionDate, referenceDate);
  if (monthsAgo <= RECENCY_THRESHOLD_MONTHS) return 1;
  const decay =
    (monthsAgo - RECENCY_THRESHOLD_MONTHS) / (COMPARABLE_WINDOW_MONTHS - RECENCY_THRESHOLD_MONTHS);
  return Math.max(RECENCY_FLOOR_WEIGHT, 1 - decay * (1 - RECENCY_FLOOR_WEIGHT));
}


// Phase 2.1–2.2 : choix du rayon et de la fenêtre. On cherche le plus petit
// rayon (toutes communes confondues) et la plus courte fenêtre qui donnent
// au moins `cible` comparables. `priorite` dit quoi élargir d'abord :
// « fenetre » = garder le rayon serré et remonter dans le temps (12 → 24 →
// 36 mois) avant d'élargir le rayon ; « rayon » = l'inverse.
export interface ReglagePaliers {
  paliersKm: number[];
  fenetresMois: number[];
  cible: number;
  priorite: "fenetre" | "rayon";
}

export interface ChoixPaliers<T> {
  retenus: T[];
  rayonKm: number;
  fenetreMois: number;
  cibleAtteinte: boolean;
}

function moinsMois(date: Date, mois: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - mois, date.getUTCDate()));
}

// Ordre dans lequel les couples (rayon, fenêtre) sont essayés.
function ordreEssais({ paliersKm, fenetresMois, priorite }: Omit<ReglagePaliers, "cible">) {
  return priorite === "fenetre"
    ? paliersKm.flatMap((rayonKm) => fenetresMois.map((fenetreMois) => ({ rayonKm, fenetreMois })))
    : fenetresMois.flatMap((fenetreMois) => paliersKm.map((rayonKm) => ({ rayonKm, fenetreMois })));
}

export function choisirParPaliers<T extends { distanceKm: number; transactionDate: Date }>(
  candidats: T[],
  referenceDate: Date,
  { paliersKm, fenetresMois, cible, priorite }: ReglagePaliers
): ChoixPaliers<T> {
  const dans = (rayonKm: number, fenetreMois: number) => {
    const debut = moinsMois(referenceDate, fenetreMois).getTime();
    return candidats.filter((c) => c.distanceKm <= rayonKm && c.transactionDate.getTime() >= debut);
  };
  for (const { rayonKm, fenetreMois } of ordreEssais({ paliersKm, fenetresMois, priorite })) {
    const retenus = dans(rayonKm, fenetreMois);
    if (retenus.length >= cible) return { retenus, rayonKm, fenetreMois, cibleAtteinte: true };
  }
  const rayonKm = paliersKm[paliersKm.length - 1];
  const fenetreMois = fenetresMois[fenetresMois.length - 1];
  return { retenus: dans(rayonKm, fenetreMois), rayonKm, fenetreMois, cibleAtteinte: false };
}

type DistancedRow = DvfTransaction & { distanceKm: number };

// Années publiées, gardées une journée par année de référence : évite une
// requête à data.gouv par estimation (et par vente au backtest).
const anneesEnMemoire = new Map<number, { jusqua: number; annees: Promise<number[]> }>();
function anneesPubliees(referenceDate: Date): Promise<number[]> {
  const cle = referenceDate.getUTCFullYear();
  const enMemoire = anneesEnMemoire.get(cle);
  if (enMemoire && enMemoire.jusqua > Date.now()) return enMemoire.annees;
  const annees = availableDvfYears(referenceDate);
  annees.catch(() => anneesEnMemoire.delete(cle));
  anneesEnMemoire.set(cle, { jusqua: Date.now() + 86_400_000, annees });
  return annees;
}

// Années publiées qui recoupent [referenceDate - fenetreMois, referenceDate[.
export function anneesUtiles(referenceDate: Date, fenetreMois: number, disponibles: number[]): number[] {
  const debut = moinsMois(referenceDate, fenetreMois).getUTCFullYear();
  const fin = new Date(referenceDate.getTime() - 1).getUTCFullYear();
  return disponibles.filter((a) => a >= debut && a <= fin);
}

// Filtres communs aux deux méthodes, appliqués en mémoire aux ventes lues.
function filtrer(
  ventes: DvfTransaction[],
  input: ComparableSelectionInput,
  window: { gte: Date; lt: Date },
  minSurface: number,
  maxSurface: number,
  radiusKm: number | null
): DistancedRow[] {
  return ventes
    .filter(
      (v) =>
        v.id !== input.excludeId &&
        v.propertyType === input.propertyType &&
        v.surface >= minSurface &&
        v.surface <= maxSurface &&
        v.transactionDate >= window.gte &&
        v.transactionDate < window.lt
    )
    .map((v) => ({ ...v, distanceKm: haversineKm(input.latitude, input.longitude, v.latitude, v.longitude) }))
    .filter((v) => radiusKm === null || v.distanceKm <= radiusKm);
}

async function queryByRadius(
  input: ComparableSelectionInput,
  annees: number[],
  radiusKm: number,
  window: { gte: Date; lt: Date },
  minSurface: number,
  maxSurface: number
): Promise<DistancedRow[]> {
  const ventes = await ventesAutour({ latitude: input.latitude, longitude: input.longitude, rayonKm: radiusKm, annees }, input.lire);
  return filtrer(ventes, input, window, minSurface, maxSurface, radiusKm);
}

function versComparable(row: DistancedRow, referenceDate: Date): Comparable {
  return {
    id: row.id,
    inseeCode: row.inseeCode,
    price: row.price,
    surface: row.surface,
    pricePerSqm: row.pricePerSqm,
    transactionDate: row.transactionDate,
    distanceKm: row.distanceKm,
    recencyWeight: recencyWeight(row.transactionDate, referenceDate),
    rooms: row.rooms,
    landSurface: row.landSurface,
    section: row.section,
  };
}

// Blocs de rayon chargés en base pour la méthode par paliers : une requête
// couvre tous les paliers jusqu'à ce rayon (index position + date, phase 1.4).
const BLOCS_CHARGEMENT_KM = [2, 5, RAYON_MAX_KM];

// Sélectionne les transactions DVF comparables à un bien : même type,
// surface ±20 %, ventes antérieures à la date de référence. Méthode
// « commune » (v1) ou « paliers » (phase 2), voir StrategieSelection.
export async function selectComparables(
  input: ComparableSelectionInput,
  options: OptionsSelection = {}
): Promise<Selection> {
  const referenceDate = input.referenceDate ?? new Date();
  const minSurface = input.surface * (1 - SURFACE_TOLERANCE);
  const maxSurface = input.surface * (1 + SURFACE_TOLERANCE);
  const strategie = options.strategie ?? SELECTION_PAR_DEFAUT.strategie;

  if (strategie === "paliers") {
    const reglage = { ...SELECTION_PAR_DEFAUT.paliers, ...options.paliers };
    const fenetreMax = Math.max(...reglage.fenetresMois);
    // Ventes antérieures à la référence uniquement (pas de fuite temporelle).
    const fenetre = { gte: moinsMois(referenceDate, fenetreMax), lt: referenceDate };
    const annees = input.annees ?? anneesUtiles(referenceDate, fenetreMax, await anneesPubliees(referenceDate));
    let charges: DistancedRow[] = [];
    let rayonCharge = 0;
    const charger = async (rayonKm: number) => {
      if (rayonKm <= rayonCharge) return;
      rayonCharge = BLOCS_CHARGEMENT_KM.find((b) => b >= rayonKm) ?? rayonKm;
      charges = await queryByRadius(input, annees, rayonCharge, fenetre, minSurface, maxSurface);
    };
    for (const essai of ordreEssais(reglage)) {
      await charger(essai.rayonKm);
      const choix = choisirParPaliers(charges, referenceDate, { ...reglage, paliersKm: [essai.rayonKm], fenetresMois: [essai.fenetreMois] });
      if (choix.cibleAtteinte) {
        return { comparables: choix.retenus.map((r) => versComparable(r, referenceDate)), strategie, rayonKm: essai.rayonKm, fenetreMois: essai.fenetreMois };
      }
    }
    const rayonMax = Math.max(...reglage.paliersKm);
    await charger(rayonMax);
    const choix = choisirParPaliers(charges, referenceDate, { ...reglage, paliersKm: [rayonMax], fenetresMois: [fenetreMax] });
    return { comparables: choix.retenus.map((r) => versComparable(r, referenceDate)), strategie, rayonKm: rayonMax, fenetreMois: fenetreMax };
  }

  // Méthode « commune » (v1) : toute la commune, élargie par rayon sous 5 ventes.
  const cutoff = moinsMois(referenceDate, COMPARABLE_WINDOW_MONTHS);
  // Ventes antérieures à la date de référence uniquement : sans borne haute,
  // un backtest « voyait » des ventes postérieures (fuite temporelle). Sans
  // effet en production, où la référence est aujourd'hui.
  const window = { gte: cutoff, lt: referenceDate };

  const annees = input.annees ?? anneesUtiles(referenceDate, COMPARABLE_WINDOW_MONTHS, await anneesPubliees(referenceDate));
  let rows = filtrer(await ventesDesCommunes([input.inseeCode], annees, input.lire), input, window, minSurface, maxSurface, null);
  let rayonKm: number | null = null;

  if (rows.length < MIN_COMPARABLES) {
    for (const radiusKm of WIDEN_RADII_KM) {
      const widened = await queryByRadius(input, annees, radiusKm, window, minSurface, maxSurface);
      if (widened.length > rows.length) {
        rows = widened;
        rayonKm = radiusKm;
      }
      if (rows.length >= MIN_COMPARABLES) break;
    }
  }

  return {
    comparables: rows.map((row) => versComparable(row, referenceDate)),
    strategie,
    rayonKm,
    fenetreMois: COMPARABLE_WINDOW_MONTHS,
  };
}
