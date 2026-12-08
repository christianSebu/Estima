import { randomUUID } from "node:crypto";
import type { GeocodedAddress } from "@/lib/geocoding/ban";
import type { PropertyType, PropertyCondition } from "@/lib/types";

export interface PropertyInput {
  address: string;
  propertyType: PropertyType;
  surface: number;
  rooms: number;
  floor?: number | null;
  hasElevator?: boolean | null;
  hasOutdoor?: boolean | null;
  hasParking?: boolean | null;
  condition?: PropertyCondition | null;
  dpeClass?: string | null;
  // Acceptés pour compatibilité avec les clients existants, plus utilisés : rien n'est enregistré.
  sourceApp: string;
  externalRef?: string | null;
}

export interface Calcul {
  estimatedValue: number;
  pricePerSqm: number;
  confidenceScore: number;
  comparablesUsed: number;
  methodology: string;
}

// Réponse de POST /api/valuations : même contrat JSON que la V1
// (sans id ni createdAt pour le bien). Les clients lisent
// valuation.estimatedValue, pricePerSqm, confidenceScore, comparablesUsed, computedAt.
export function construireReponse(geo: GeocodedAddress, input: PropertyInput, calcul: Calcul, maintenant: Date) {
  return {
    property: {
      address: geo.label,
      postalCode: geo.postalCode,
      city: geo.city,
      inseeCode: geo.inseeCode,
      latitude: geo.latitude,
      longitude: geo.longitude,
      propertyType: input.propertyType,
      surface: input.surface,
      rooms: input.rooms,
      floor: input.floor ?? null,
      hasElevator: input.hasElevator ?? null,
      hasOutdoor: input.hasOutdoor ?? null,
      hasParking: input.hasParking ?? null,
      condition: input.condition ?? null,
      dpeClass: input.dpeClass ?? null,
      sourceApp: input.sourceApp,
      externalRef: input.externalRef ?? null,
    },
    valuation: { id: randomUUID(), ...calcul, computedAt: maintenant },
  };
}
