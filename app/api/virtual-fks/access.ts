import { requireConnectionAccess } from "@/lib/auth/session";

// A virtual FK names both ends by connection id, and reading a row through
// one resolves label values out of the other (see labelJobsFor in
// app/api/data/crud.ts) — so it is a read path into the target connection.
// Both ends therefore need read access, on write *and* on read: creating one
// against a connection you can't read would otherwise siphon its values out
// through a table you can, and listing one leaks the far side's schema.
type Ends = { fromConnection: string; toConnection: string };

export async function requireBothEnds(fk: Ends): Promise<void> {
  await requireConnectionAccess(fk.fromConnection, "read");
  await requireConnectionAccess(fk.toConnection, "read");
}

export function bothEndsReadable(readable: "all" | Set<string>) {
  return (fk: Ends) => readable === "all" || (readable.has(fk.fromConnection) && readable.has(fk.toConnection));
}
