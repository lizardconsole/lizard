import { hashKey } from "@tanstack/react-query";

export function isEqual(a: unknown, b: unknown): boolean {
  return hashKey([a]) === hashKey([b]);
}
