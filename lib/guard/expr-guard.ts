import { GuardError } from "./guard-error";

export function assertSafeFragment(sql: string): string {
  if (/;|--|\/\*|#/.test(sql)) {
    throw new GuardError("Expression may not contain ; or a comment sequence (--, /*, #)");
  }
  return sql;
}
