export function stableJitter(seed: string, spread: number): number {
  if (spread <= 0) return 0;
  let hash = 0;
  for (const ch of seed) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) | 0;
  return Math.abs(hash) % spread;
}
