import { prisma } from "@/lib/db";
import { selectComparables } from "@/lib/valuation/comparables";
import { computeReferencePrice, cibleSimilarite } from "@/lib/valuation/pricing";
import { computeAdjustmentMultiplier, confianceAjustee } from "@/lib/valuation/adjustments";
import { upsertProperty, type PropertyInput } from "@/lib/valuation/property";
import { sectionCadastrale } from "@/lib/geocoding/cadastre";
import { reindexer, REINDEXATION_PAR_DEFAUT } from "@/lib/market-index/reindexation";

// Bump si l'algo change de façon significative (traçabilité, spec §3).
// v2 (phase 1) : données DVF nettoyées (mutations mixtes, planchers),
// confiance robuste (MAD), pondération par nombre de pièces (appartements).
// v3 (phase 2) : sélection par paliers de rayon et de fenêtre, même section
// cadastrale surpondérée.
// v4 (phase 4) : extérieur et parking plus appliqués aux maisons, confiance
// réduite pour un bien neuf (DPE et rez-de-chaussée prêts mais désactivés).
export const VALUATION_METHODOLOGY = "v4";

export class InsufficientDataError extends Error {}

// Assemble le pipeline complet (spec §4, point 6) : géocodage -> Property
// -> sélection des comparables -> prix/m² de référence -> ajustements ->
// Valuation persistée.
export async function createValuation(input: PropertyInput) {
  const property = await upsertProperty(input);

  // Comparables et section cadastrale du bien en parallèle (la section ne
  // sert qu'à pondérer, phase 2.3).
  const [{ comparables: bruts }, section] = await Promise.all([
    selectComparables({
      inseeCode: property.inseeCode,
      latitude: property.latitude,
      longitude: property.longitude,
      propertyType: property.propertyType,
      surface: property.surface,
    }),
    sectionCadastrale(property.latitude, property.longitude),
  ]);

  // Phase 3 : prix des comparables ramenés à aujourd'hui (indices Notaires-INSEE).
  const { comparables, trace } = REINDEXATION_PAR_DEFAUT
    ? reindexer(bruts, { inseeCode: property.inseeCode, propertyType: property.propertyType, referenceDate: new Date() })
    : { comparables: bruts, trace: null };

  const { pricePerSqm: referencePricePerSqm, confidenceScore, comparablesUsed } = computeReferencePrice(comparables, {
    // Le terrain du bien n'est pas transmis par l'API : seule la similarité en pièces s'applique.
    cible: cibleSimilarite({
      propertyType: property.propertyType,
      rooms: property.rooms,
      surface: property.surface,
      section,
      inseeCode: property.inseeCode,
    }),
  });

  if (referencePricePerSqm === null) {
    throw new InsufficientDataError(
      `Aucune donnée DVF disponible pour ce secteur (commune ${property.inseeCode})`
    );
  }

  const { multiplier } = computeAdjustmentMultiplier({
    propertyType: property.propertyType,
    dpeClass: property.dpeClass,
    floor: property.floor,
    hasElevator: property.hasElevator,
    hasOutdoor: property.hasOutdoor,
    hasParking: property.hasParking,
    condition: property.condition,
  });

  const adjustedPricePerSqm = referencePricePerSqm * multiplier;
  const estimatedValue = adjustedPricePerSqm * property.surface;

  const valuation = await prisma.valuation.create({
    data: {
      propertyId: property.id,
      estimatedValue,
      pricePerSqm: adjustedPricePerSqm,
      confidenceScore: confianceAjustee(confidenceScore, property.condition),
      comparablesUsed,
      // Série et trimestre de réindexation tracés tant que l'API n'a pas de champ dédié (phase 5).
      methodology: trace ? `${VALUATION_METHODOLOGY}+indice:${trace.serie}@${trace.trimestreReference}` : VALUATION_METHODOLOGY,
    },
  });

  return { property, valuation };
}
