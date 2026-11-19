import { permission } from "@/lib/auth/permission";

interface Ends {
  fromConnection: string;
  toConnection: string;
}

export async function requireEditAccess(fk: Ends): Promise<void> {
  await permission.connection(fk.toConnection, "read");
  await permission.metadata(fk.fromConnection);
}

export function bothEndsReadable(readable: "all" | Set<string>) {
  return (fk: Ends) => readable === "all" || (readable.has(fk.fromConnection) && readable.has(fk.toConnection));
}
