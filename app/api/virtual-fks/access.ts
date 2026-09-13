import { requireConnectionAccess } from "@/lib/auth/session";

type Ends = { fromConnection: string; toConnection: string };

export async function requireBothEnds(fk: Ends): Promise<void> {
  await requireConnectionAccess(fk.fromConnection, "read");
  await requireConnectionAccess(fk.toConnection, "read");
}

export function bothEndsReadable(readable: "all" | Set<string>) {
  return (fk: Ends) => readable === "all" || (readable.has(fk.fromConnection) && readable.has(fk.toConnection));
}
