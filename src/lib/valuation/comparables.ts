import { prisma } from "@/lib/db";
import { PropertyType } from "@/generated/prisma/client";

const COMPARABLE_WINDOW_MONTHS = 24;
const RECENCY_THRESHOLD_MONTHS = 12;
const RECENCY_FLOOR_WEIGHT = 0.3;
const SURFACE_TOLERANCE = 0.2;
const MIN_COMPARABLES = 5;
// L'API commune de l'Etat n'expose plus d'adjacence administrative
// (champ "limitrophes" retiré de geo.api.gouv.fr) — on élargit donc par
// rayon géographique croissant plutôt que par vraie commune limitrophe,
// en s'appuyant sur les lat/lon déjà en cache DVF.
const WIDEN_RADII_KM = [3, 5, 8, 12, 20];

export interface ComparableSelectionInput {
  inseeCode: string;
  latitude: number;
  longitude: number;
  propertyType: PropertyType;
  surface: number;
  referenceDate?: Date;
  // Backtest (phase 0) : vente testée, à écarter de ses propres comparables.
  excludeId?: string;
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
  paliers: { paliersKm: [0.3, 0.6, 1, 2, 3, 5, 8, 12, 20], fenetresMois: [12, 24, 36], cible: 20, priorite: "fenetre" },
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

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function boundingBox(lat: number, lon: number, radiusKm: number) {
  const latDelta = radiusKm / 111;
  const lonDelta = radiusKm / (111 * Math.cos(toRad(lat)));
  return {
    minLat: lat - latDelta,
    maxLat: lat + latDelta,
    minLon: lon - lonDelta,
    maxLon: lon + lonDelta,
  };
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

interface DistancedRow {
  id: string;
  inseeCode: string;
  price: number;
  surface: number;
  pricePerSqm: number;
  transactionDate: Date;
  latitude: number;
  longitude: number;
  distanceKm: number;
  rooms: number | null;
  landSurface: number | null;
  section: string | null;
}

async function queryByRadius(
  input: ComparableSelectionInput,
  radiusKm: number,
  window: { gte: Date; lt: Date },
  minSurface: number,
  maxSurface: number
): Promise<DistancedRow[]> {
  const bbox = boundingBox(input.latitude, input.longitude, radiusKm);
  const rows = await prisma.dvfTransactionCache.findMany({
    where: {
      id: input.excludeId ? { not: input.excludeId } : undefined,
      propertyType: input.propertyType,
      surface: { gte: minSurface, lte: maxSurface },
      transactionDate: window,
      latitude: { gte: bbox.minLat, lte: bbox.maxLat },
      longitude: { gte: bbox.minLon, lte: bbox.maxLon },
    },
  });
  return rows
    .map((row) => ({
      ...row,
      distanceKm: haversineKm(input.latitude, input.longitude, row.latitude, row.longitude),
    }))
    .filter((row) => row.distanceKm <= radiusKm);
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
const BLOCS_CHARGEMENT_KM = [2, 5, 20];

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
    let charges: DistancedRow[] = [];
    let rayonCharge = 0;
    const charger = async (rayonKm: number) => {
      if (rayonKm <= rayonCharge) return;
      rayonCharge = BLOCS_CHARGEMENT_KM.find((b) => b >= rayonKm) ?? rayonKm;
      charges = await queryByRadius(input, rayonCharge, fenetre, minSurface, maxSurface);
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

  const sameCommune = await prisma.dvfTransactionCache.findMany({
    where: {
      id: input.excludeId ? { not: input.excludeId } : undefined,
      inseeCode: input.inseeCode,
      propertyType: input.propertyType,
      surface: { gte: minSurface, lte: maxSurface },
      transactionDate: window,
    },
  });

  let rows: DistancedRow[] = sameCommune.map((row) => ({
    ...row,
    distanceKm: haversineKm(input.latitude, input.longitude, row.latitude, row.longitude),
  }));
  let rayonKm: number | null = null;

  if (rows.length < MIN_COMPARABLES) {
    for (const radiusKm of WIDEN_RADII_KM) {
      const widened = await queryByRadius(input, radiusKm, window, minSurface, maxSurface);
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
