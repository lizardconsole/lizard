// Statement-boundary guard for a raw SQL expression fragment (a virtual
// column's definition) — not a whole-statement validator like guardSql's.
// The DB itself is trusted to reject a semantically invalid expression at
// query time; this only blocks a fragment from escaping the parenthesized
// slot it's always rendered into (lib/data/column-sql.ts).
import { GuardError } from "./guard-error";

export function assertSafeFragment(sql: string): string {
  if (/;|--|\/\*|#/.test(sql)) {
    throw new GuardError("Expression may not contain ; or a comment sequence (--, /*, #)");
  }
  return sql;
}
