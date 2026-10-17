import path from "node:path";

export function resolveFromCwd(location: string): string {
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), location);
}
