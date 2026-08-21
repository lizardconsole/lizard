// Postgres reltuples is -1 and MySQL table_rows is NULL until a table has been
// analyzed. That means "unknown", not "empty" — and unknown has to read as
// large, since every guard downstream picks the cheap path for big tables.
export const ROW_ESTIMATE_UNKNOWN = -1;

export function isRowEstimateKnown(estimate: number): boolean {
  return estimate >= 0;
}

// False for an unknown estimate, so a never-analyzed table is never mistaken
// for a small one.
export function isSmallTable(estimate: number, threshold: number): boolean {
  return estimate >= 0 && estimate < threshold;
}

export function formatRowEstimate(estimate: number): string | null {
  return estimate >= 0 ? estimate.toLocaleString() : null;
}
