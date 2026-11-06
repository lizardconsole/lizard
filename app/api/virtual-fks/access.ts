import { permission } from "@/lib/auth/permission";

type Ends = { fromConnection: string; toConnection: string };

export async function requireBothEnds(fk: Ends): Promise<void> {
  await permission.connection(fk.fromConnection, "read");
  await permission.connection(fk.toConnection, "read");
}

export function bothEndsReadable(readable: "all" | Set<string>) {
  return (fk: Ends) => readable === "all" || (readable.has(fk.fromConnection) && readable.has(fk.toConnection));
}
