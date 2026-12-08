import { haversineKm } from "@/lib/geo";
import donnees from "./communes.json";

// [code INSEE, latitude du centre, longitude du centre, rayon équivalent en km]
// (scripts/import-communes.ts).
type Ligne = [string, number, number, number];
const COMMUNES = donnees as Ligne[];

// Plafond de fichiers à lire par chargement : tient le délai des clients
// (30 s) même pour un rayon de 10 km autour de Paris.
export const MAX_COMMUNES = 60;

// Communes dont le territoire peut recouper le cercle (rayonKm) autour du
// point, assimilées à un disque de même aire : les plus proches d'abord.
export function communesProches(latitude: number, longitude: number, rayonKm: number, max = MAX_COMMUNES): string[] {
  return COMMUNES.map(([code, lat, lon, rayon]) => ({ code, distance: haversineKm(latitude, longitude, lat, lon), rayon }))
    .filter((c) => c.distance <= rayonKm + c.rayon)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, max)
    .map((c) => c.code);
}
