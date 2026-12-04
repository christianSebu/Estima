import type { Comparable } from "@/lib/valuation/comparables";

const PROXIMITY_FULL_WEIGHT_KM = 1;
const PROXIMITY_MAX_KM = 20;
const PROXIMITY_FLOOR_WEIGHT = 0.3;

// Le score sature à 1 à partir de ce nombre de comparables ; en dessous,
// countScore pénalise linéairement. Valeurs à affiner en #12.
const CONFIDENCE_TARGET_COUNT = 15;
// Coefficient de variation (écart-type / moyenne) au-delà duquel la
// dispersion fait tomber le score de confiance à 0.
const CONFIDENCE_MAX_CV = 0.5;

// Phase 1.2 — filtre des comparables extrêmes et dispersion robuste.
// « iqr » : bornes de Tukey [Q1 − 1,5 × IQR ; Q3 + 1,5 × IQR] ;
// « p5p95 » : on garde les prix/m² entre les centiles 5 et 95.
export type FiltreExtremes = "aucun" | "iqr" | "p5p95";
// « mad » : 1,4826 × écart absolu médian / médiane, insensible à un extrême
// isolé ; « ecart-type » : ancien calcul (écart-type / moyenne).
export type MesureDispersion = "ecart-type" | "mad";
export interface OptionsPrix {
  filtre?: FiltreExtremes;
  dispersion?: MesureDispersion;
  // Phase 1.3 — similarité au bien estimé (`cible`) : chaque pièce d'écart
  // multiplie le poids par `penalitePiece` (1 = désactivé) ; le rapport des
  // terrains (petit / grand) est élevé à `exposantTerrain` (0 = désactivé).
  penalitePiece?: number;
  exposantTerrain?: number;
  // Phase 2.3 — rapport des surfaces élevé à `exposantSurface` (0 = désactivé) ;
  // poids multiplié par `bonusSection` pour une vente de la même section
  // cadastrale (micro-quartier) et par `bonusCommune` pour la même commune
  // (1 = désactivé).
  exposantSurface?: number;
  bonusSection?: number;
  bonusCommune?: number;
  cible?: CibleSimilarite;
}

export interface CibleSimilarite {
  rooms?: number | null;
  landSurface?: number | null;
  surface?: number | null;
  section?: string | null;
  inseeCode?: string | null;
}
type ReglageSimilarite = Pick<OptionsPrix, "exposantSurface" | "bonusSection" | "bonusCommune">;
// Choix retenus au backtest (docs/backtest.md, phase 1) : pas de filtre des
// extrêmes (aucun gain d'erreur, couverture en baisse), dispersion robuste,
// pénalité de 0,3 par pièce d'écart (appartements), terrain non retenu
// (effet instable d'un échantillon à l'autre : désactivé).
export const OPTIONS_PAR_DEFAUT: Required<Omit<OptionsPrix, "cible">> = {
  filtre: "aucun",
  dispersion: "mad",
  penalitePiece: 0.3,
  exposantTerrain: 0,
  // Phase 2.3 : surface et commune sans effet mesurable (désactivées) ;
  // même section cadastrale ×3 (MdAPE −0,2 à −0,3 pt sur trois échantillons).
  exposantSurface: 0,
  bonusSection: 3,
  bonusCommune: 1,
};

// Critère de similarité par type de bien (phase 1.3) : le nombre de pièces
// pour un appartement, le terrain pour une maison — le nombre de pièces
// dégradait l'estimation des maisons au backtest.
export function cibleSimilarite(bien: {
  propertyType: "APPARTEMENT" | "MAISON";
  rooms?: number | null;
  landSurface?: number | null;
  surface: number;
  section?: string | null;
  inseeCode: string;
}): CibleSimilarite {
  const { propertyType, rooms, landSurface, ...commun } = bien;
  return propertyType === "APPARTEMENT" ? { rooms, ...commun } : { landSurface, ...commun };
}
// En dessous, pas assez de ventes pour juger qu'une vente est extrême : rien
// n'est retiré. Valeur provisoire (le filtre IQR n'a pas de sens sur 3 points).
export const SEUIL_FILTRAGE = 10;
const TUKEY_K = 1.5;
const MAD_VERS_ECART_TYPE = 1.4826;

export interface ReferencePriceResult {
  pricePerSqm: number | null;
  confidenceScore: number;
  comparablesUsed: number;
  // Fourchette P25–P75 pondérée des prix/m² des comparables (mêmes poids que
  // la médiane) — mesurée par le backtest, exposée par l'API en phase 5.
  range: { p25: number; p75: number } | null;
  // Comparables écartés comme extrêmes (phase 1.2), tracés dans la méthodologie.
  ecartes: number;
}

// Poids plein jusqu'à 1km, dégressif linéairement jusqu'à un plancher de
// 0.3 à 20km (borne haute de l'élargissement géographique de #4).
export function proximityWeight(distanceKm: number): number {
  if (distanceKm <= PROXIMITY_FULL_WEIGHT_KM) return 1;
  const decay =
    (distanceKm - PROXIMITY_FULL_WEIGHT_KM) / (PROXIMITY_MAX_KM - PROXIMITY_FULL_WEIGHT_KM);
  return Math.max(PROXIMITY_FLOOR_WEIGHT, 1 - decay * (1 - PROXIMITY_FLOOR_WEIGHT));
}

// Quantile pondéré : première valeur (triée) où le poids cumulé atteint q
// du poids total. q = 0,5 donne exactement l'ancienne médiane pondérée.
export function weightedQuantile(values: { value: number; weight: number }[], q: number): number | null {
  const totalWeight = values.reduce((sum, v) => sum + v.weight, 0);
  if (totalWeight <= 0) return null;

  const sorted = [...values].sort((a, b) => a.value - b.value);
  let cumulative = 0;
  for (const item of sorted) {
    cumulative += item.weight;
    if (cumulative >= totalWeight * q) return item.value;
  }
  return sorted[sorted.length - 1].value;
}

function mediane(values: number[]): number {
  const tries = [...values].sort((a, b) => a - b);
  const milieu = Math.floor(tries.length / 2);
  return tries.length % 2 === 1 ? tries[milieu] : (tries[milieu - 1] + tries[milieu]) / 2;
}

function quantile(values: number[], q: number): number {
  return weightedQuantile(values.map((value) => ({ value, weight: 1 })), q)!;
}

// Retire les prix/m² extrêmes du jeu de comparables, s'il est assez grand.
export function ecarterExtremes(
  comparables: Comparable[],
  filtre: FiltreExtremes
): { retenus: Comparable[]; ecartes: number } {
  if (filtre === "aucun" || comparables.length < SEUIL_FILTRAGE) return { retenus: comparables, ecartes: 0 };
  const prix = comparables.map((c) => c.pricePerSqm);
  let bas: number;
  let haut: number;
  if (filtre === "iqr") {
    const q1 = quantile(prix, 0.25);
    const q3 = quantile(prix, 0.75);
    bas = q1 - TUKEY_K * (q3 - q1);
    haut = q3 + TUKEY_K * (q3 - q1);
  } else {
    bas = quantile(prix, 0.05);
    haut = quantile(prix, 0.95);
  }
  const retenus = comparables.filter((c) => c.pricePerSqm >= bas && c.pricePerSqm <= haut);
  return { retenus, ecartes: comparables.length - retenus.length };
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function stdDev(values: number[], avg: number): number {
  const variance = values.reduce((sum, v) => sum + (v - avg) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

// Score 0-1 basé sur le nombre de comparables (sature à 1 au-delà de
// CONFIDENCE_TARGET_COUNT) et leur dispersion relative — coefficient de
// variation plutôt qu'écart-type brut, pour rester comparable d'un marché
// à l'autre (un écart-type de 500€/m² n'a pas le même sens à Chelles qu'à
// Neuilly).
function computeConfidenceScore(comparables: Comparable[], dispersion: MesureDispersion): number {
  const n = comparables.length;
  if (n === 0) return 0;

  const countScore = Math.min(1, n / CONFIDENCE_TARGET_COUNT);
  if (n === 1) return countScore;

  const prices = comparables.map((c) => c.pricePerSqm);
  let coefficientOfVariation: number;
  if (dispersion === "mad") {
    const centre = mediane(prices);
    const mad = mediane(prices.map((p) => Math.abs(p - centre)));
    coefficientOfVariation = centre > 0 ? (MAD_VERS_ECART_TYPE * mad) / centre : 0;
  } else {
    const avg = mean(prices);
    coefficientOfVariation = avg > 0 ? stdDev(prices, avg) / avg : 0;
  }
  const dispersionScore = Math.max(0, 1 - coefficientOfVariation / CONFIDENCE_MAX_CV);

  return countScore * dispersionScore;
}

// Prix/m² de référence = médiane pondérée des comparables (poids =
// récence × proximité géographique), avec un score de confiance dérivé
// du nombre de comparables et de leur dispersion (spec §4, points 3 et 5).
// Poids de similarité d'un comparable au bien estimé (phase 1.3). Une
// donnée inconnue d'un côté ou de l'autre ne pénalise pas.
export function poidsSimilarite(
  c: Pick<Comparable, "rooms" | "landSurface" | "surface" | "section" | "inseeCode">,
  cible: CibleSimilarite | undefined,
  penalitePiece: number,
  exposantTerrain: number,
  { exposantSurface = 0, bonusSection = 1, bonusCommune = 1 }: ReglageSimilarite = {}
): number {
  let poids = 1;
  if (penalitePiece < 1 && cible?.rooms && c.rooms) {
    poids *= penalitePiece ** Math.abs(c.rooms - cible.rooms);
  }
  if (exposantTerrain > 0 && cible?.landSurface && c.landSurface) {
    poids *= (Math.min(c.landSurface, cible.landSurface) / Math.max(c.landSurface, cible.landSurface)) ** exposantTerrain;
  }
  if (exposantSurface > 0 && cible?.surface && c.surface) {
    poids *= (Math.min(c.surface, cible.surface) / Math.max(c.surface, cible.surface)) ** exposantSurface;
  }
  // Le code de section (ex. « AB ») n'est unique qu'au sein d'une commune.
  const memeCommune = !!cible?.inseeCode && c.inseeCode === cible.inseeCode;
  if (memeCommune) poids *= bonusCommune;
  if (memeCommune && cible?.section && c.section === cible.section) poids *= bonusSection;
  return poids;
}

export function computeReferencePrice(tous: Comparable[], options: OptionsPrix = {}): ReferencePriceResult {
  const reglage = { ...OPTIONS_PAR_DEFAUT, ...options };
  const { filtre, dispersion, penalitePiece, exposantTerrain } = reglage;
  const { retenus: comparables, ecartes } = ecarterExtremes(tous, filtre);
  const weighted = comparables.map((c) => ({
    value: c.pricePerSqm,
    weight:
      c.recencyWeight *
      proximityWeight(c.distanceKm) *
      poidsSimilarite(c, options.cible, penalitePiece, exposantTerrain, reglage),
  }));

  const p25 = weightedQuantile(weighted, 0.25);
  const p75 = weightedQuantile(weighted, 0.75);
  return {
    pricePerSqm: weightedQuantile(weighted, 0.5),
    confidenceScore: computeConfidenceScore(comparables, dispersion),
    comparablesUsed: comparables.length,
    range: p25 !== null && p75 !== null ? { p25, p75 } : null,
    ecartes,
  };
}
