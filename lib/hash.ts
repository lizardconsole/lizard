import { createHash } from "node:crypto";
import { NUL } from "@/lib/utils";

export type HashPart = string | Uint8Array;

export function sha256(first: HashPart, ...rest: HashPart[]): string {
  const hash = createHash("sha256").update(first);
  for (const part of rest) hash.update(NUL).update(part);
  return hash.digest("hex");
}

export function sha1(first: HashPart, ...rest: HashPart[]) {
  const hash = createHash("sha1").update(first);
  for (const part of rest) hash.update(NUL).update(part);
  return hash.digest("hex");
}
