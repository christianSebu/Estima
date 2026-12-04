import { PropertyCondition } from "@/generated/prisma/enums";

// Seuil à partir duquel un étage est considéré "élevé" (spec §4, point 4).
// Valeur non précisée par la spec — 4e étage et au-delà, à recalibrer en #12.
const HIGH_FLOOR_THRESHOLD = 4;

// Chaque coefficient reprend le milieu de la fourchette donnée par la spec
// (ex: étage élevé sans ascenseur -3 à -5% -> -4%). À affiner en #12.
//
// L'ajustement extérieur ne varie pas avec la surface extérieure comme le
// suggère la spec : le schéma Property ne capture qu'un booléen
// `hasOutdoor` (pas de surface dédiée), donc valeur fixe au milieu de la
// fourchette (+3 à +8% -> +5%).
//
const COEFFICIENTS = {
  highFloorNoElevator: -0.04,
  highFloorWithElevator: 0.02,
  outdoor: 0.05,
  parking: 0.035,
  needsRenovation: -0.125,
  // Phase 4 — VALEUR PROVISOIRE, désactivée par défaut : décote usuelle d'un
  // rez-de-chaussée d'appartement (moins de lumière, vis-à-vis, sécurité).
  // DVF ne donne pas l'étage : non mesurable au backtest.
  groundFloor: -0.05,
} as const;

// Phase 4 — VALEURS PROVISOIRES, désactivées par défaut. Écart à la classe D
// (classe la plus fréquente, donc proche de l'effet moyen déjà présent dans
// les comparables). Ordre de grandeur des études « valeur verte » des
// Notaires de France, réduit par prudence. DVF ne donne pas le DPE : à
// calibrer en rapprochant DVF et les DPE de l'ADEME (phase 6).
export const COEFFICIENTS_DPE: Record<string, number> = {
  A: 0.05,
  B: 0.04,
  C: 0.02,
  D: 0,
  E: -0.02,
  F: -0.05,
  G: -0.07,
};

// Phase 4 — VALEUR PROVISOIRE. Les ventes en VEFA (neuf) sont absentes des
// comparables DVF utilisés : le prix d'un bien neuf est estimé sur l'ancien,
// sans prime inventée, et la confiance est réduite d'autant.
export const CONFIANCE_NEUF = 0.7;

export function confianceAjustee(confiance: number, condition?: PropertyCondition | null): number {
  return condition === PropertyCondition.NEUF ? confiance * CONFIANCE_NEUF : confiance;
}

// Ajustements non mesurables au backtest : désactivés par défaut (spec 4.2).
export interface OptionsAjustements {
  dpe?: boolean;
  rezDeChaussee?: boolean;
}
export const AJUSTEMENTS_PAR_DEFAUT: Required<OptionsAjustements> = { dpe: false, rezDeChaussee: false };

export interface AdjustmentInput {
  propertyType?: "APPARTEMENT" | "MAISON";
  dpeClass?: string | null;
  floor?: number | null;
  hasElevator?: boolean | null;
  hasOutdoor?: boolean | null;
  hasParking?: boolean | null;
  condition?: PropertyCondition | null;
}

export interface AdjustmentFactor {
  factor: keyof typeof COEFFICIENTS | "dpe";
  rate: number;
}

export interface AdjustmentResult {
  multiplier: number;
  factors: AdjustmentFactor[];
}

// Combine les coefficients multiplicativement : (1+r1)*(1+r2)*... plutôt
// qu'une somme des taux, pour rester cohérent même si plusieurs facteurs
// négatifs se cumulent (une somme brute pourrait descendre sous -100%).
export function computeAdjustmentMultiplier(input: AdjustmentInput, options: OptionsAjustements = {}): AdjustmentResult {
  const { dpe, rezDeChaussee } = { ...AJUSTEMENTS_PAR_DEFAUT, ...options };
  const factors: AdjustmentFactor[] = [];
  const maison = input.propertyType === "MAISON";

  if (input.floor != null && input.floor >= HIGH_FLOOR_THRESHOLD) {
    factors.push(
      input.hasElevator
        ? { factor: "highFloorWithElevator", rate: COEFFICIENTS.highFloorWithElevator }
        : { factor: "highFloorNoElevator", rate: COEFFICIENTS.highFloorNoElevator }
    );
  }

  if (rezDeChaussee && !maison && input.floor === 0) {
    factors.push({ factor: "groundFloor", rate: COEFFICIENTS.groundFloor });
  }

  // Phase 4.1 : le prix DVF d'une maison inclut déjà jardin et garage dans
  // la grande majorité des cas — ne pas les compter une seconde fois.
  if (input.hasOutdoor && !maison) {
    factors.push({ factor: "outdoor", rate: COEFFICIENTS.outdoor });
  }

  if (input.hasParking && !maison) {
    factors.push({ factor: "parking", rate: COEFFICIENTS.parking });
  }

  if (input.condition === PropertyCondition.A_RENOVER) {
    factors.push({ factor: "needsRenovation", rate: COEFFICIENTS.needsRenovation });
  }

  const tauxDpe = input.dpeClass ? COEFFICIENTS_DPE[input.dpeClass.toUpperCase()] : undefined;
  if (dpe && tauxDpe) {
    factors.push({ factor: "dpe", rate: tauxDpe });
  }

  const multiplier = factors.reduce((acc, item) => acc * (1 + item.rate), 1);
  return { multiplier, factors };
}
