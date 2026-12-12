import { v7 } from "uuid";

export { v7 };

export function uniqueSqlName(prefix: string): string {
  return `${prefix}_${v7().replaceAll("-", "")}`;
}
