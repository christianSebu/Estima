// Métriques du backtest (phase 0 des specs d'amélioration) — logique pure,
// testée dans backtest-metrics.test.ts. Le script scripts/backtest.ts les
// calcule sur des ventes DVF réelles, valorisées comme si elles étaient
// inconnues.

export interface ResultatBacktest {
  propertyType: string;
  departement: string;
  comparables: number;
  confiance: number;
  estimation: number | null; // null = estimation impossible
  reel: number;
  dansFourchette: boolean | null; // prix réel dans la fourchette P25–P75
}

export interface Mesures {
  echantillon: number;
  echecs: number;
  tauxEchec: number;
  mdape: number | null; // erreur absolue relative médiane
  mape: number | null; // erreur absolue relative moyenne
  biaisMedian: number | null; // erreur relative signée médiane (> 0 : surestimation)
  couverture: number | null; // part des prix réels dans la fourchette P25–P75
  // Corrélation de rangs (Spearman) entre le score de confiance et l'erreur
  // absolue : la plus négative possible (plus de confiance, moins d'erreur).
  correlationConfianceErreur: number | null;
}

function mediane(valeurs: number[]): number | null {
  if (valeurs.length === 0) return null;
  const tries = [...valeurs].sort((a, b) => a - b);
  const milieu = Math.floor(tries.length / 2);
  return tries.length % 2 === 1 ? tries[milieu] : (tries[milieu - 1] + tries[milieu]) / 2;
}

// Rangs moyens (ex aequo : rang moyen du groupe), à partir de 1.
function rangs(valeurs: number[]): number[] {
  const ordre = valeurs.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const resultat = new Array<number>(valeurs.length);
  for (let debut = 0; debut < ordre.length; ) {
    let fin = debut;
    while (fin + 1 < ordre.length && ordre[fin + 1].v === ordre[debut].v) fin++;
    for (let k = debut; k <= fin; k++) resultat[ordre[k].i] = (debut + fin) / 2 + 1;
    debut = fin + 1;
  }
  return resultat;
}

// Corrélation de Spearman : corrélation de Pearson entre les rangs.
export function correlationRangs(x: number[], y: number[]): number | null {
  if (x.length < 2) return null;
  const rx = rangs(x);
  const ry = rangs(y);
  const moyenne = (v: number[]) => v.reduce((s, a) => s + a, 0) / v.length;
  const mx = moyenne(rx);
  const my = moyenne(ry);
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < rx.length; i++) {
    cov += (rx[i] - mx) * (ry[i] - my);
    vx += (rx[i] - mx) ** 2;
    vy += (ry[i] - my) ** 2;
  }
  return vx && vy ? cov / Math.sqrt(vx * vy) : null;
}

export function mesurer(resultats: ResultatBacktest[]): Mesures {
  const reussis = resultats.filter((r) => r.estimation !== null);
  const erreurs = reussis.map((r) => (r.estimation! - r.reel) / r.reel);
  const absolues = erreurs.map(Math.abs);
  const avecFourchette = reussis.filter((r) => r.dansFourchette !== null);
  return {
    echantillon: resultats.length,
    echecs: resultats.length - reussis.length,
    tauxEchec: resultats.length ? (resultats.length - reussis.length) / resultats.length : 0,
    mdape: mediane(absolues),
    mape: absolues.length ? absolues.reduce((s, e) => s + e, 0) / absolues.length : null,
    biaisMedian: mediane(erreurs),
    couverture: avecFourchette.length ? avecFourchette.filter((r) => r.dansFourchette).length / avecFourchette.length : null,
    correlationConfianceErreur: correlationRangs(
      reussis.map((r) => r.confiance),
      absolues
    ),
  };
}

export function trancheVolume(n: number): string {
  if (n < 5) return "0-4";
  if (n < 15) return "5-14";
  if (n < 50) return "15-49";
  return "50+";
}

export function trancheConfiance(score: number): string {
  const bas = Math.min(Math.floor(score * 5), 4) / 5;
  return `${bas.toFixed(1)}-${(bas + 0.2).toFixed(1)}`;
}

// Mesures globales et par segment (type, département, volume, confiance).
export function mesurerParSegment(resultats: ResultatBacktest[]) {
  const grouper = (cle: (r: ResultatBacktest) => string) => {
    const groupes = new Map<string, ResultatBacktest[]>();
    for (const r of resultats) groupes.set(cle(r), [...(groupes.get(cle(r)) ?? []), r]);
    return Object.fromEntries([...groupes].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, mesurer(v)]));
  };
  return {
    global: mesurer(resultats),
    parType: grouper((r) => r.propertyType),
    parDepartement: grouper((r) => r.departement),
    parVolume: grouper((r) => trancheVolume(r.comparables)),
    parConfiance: grouper((r) => trancheConfiance(r.confiance)),
  };
}
