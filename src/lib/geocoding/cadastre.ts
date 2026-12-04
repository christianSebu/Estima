// Section cadastrale d'un point (phase 2.3) : micro-quartier utilisé pour
// surpondérer les ventes DVF de la même section. API Carto de l'IGN
// (cadastre), publique, sans clé.

const API_CARTO_PARCELLE = "https://apicarto.ign.fr/api/cadastre/parcelle";

// Identifiant de parcelle DGFiP (14 caractères) : commune (5) + préfixe (3)
// + section (2) + numéro (4) — même format que `id_parcelle` de geo-dvf.
export function sectionDepuisIdu(idu: string | null | undefined): string | null {
  return idu && idu.length === 14 ? idu.slice(8, 10) : null;
}

// null si le service ne répond pas ou si le point ne tombe sur aucune
// parcelle : l'estimation se fait alors sans le bonus de section.
export async function sectionCadastrale(latitude: number, longitude: number): Promise<string | null> {
  const geom = JSON.stringify({ type: "Point", coordinates: [longitude, latitude] });
  try {
    const response = await fetch(`${API_CARTO_PARCELLE}?geom=${encodeURIComponent(geom)}`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { features?: { properties?: { idu?: string } }[] };
    return sectionDepuisIdu(data.features?.[0]?.properties?.idu);
  } catch {
    return null;
  }
}
