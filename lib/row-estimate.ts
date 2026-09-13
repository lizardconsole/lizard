export const ROW_ESTIMATE_UNKNOWN = -1;

export function isRowEstimateKnown(estimate: number): boolean {
  return estimate >= 0;
}

export function isSmallTable(estimate: number, threshold: number): boolean {
  return estimate >= 0 && estimate < threshold;
}

export function formatRowEstimate(estimate: number): string | null {
  return estimate >= 0 ? estimate.toLocaleString() : null;
}
