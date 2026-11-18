import { permission } from "@/lib/auth/permission";
import { AuthError } from "@/lib/auth/session";

interface Ends {
  fromConnection: string;
  toConnection: string;
}

export async function requireBothEnds(fk: Ends): Promise<void> {
  await permission.connection(fk.fromConnection, "read");
  await permission.connection(fk.toConnection, "read");
}

export async function requireEditAccess(fk: Ends): Promise<void> {
  await requireBothEnds(fk);
  try {
    await permission.anyTeam("manager");
  } catch (e) {
    if (!(e instanceof AuthError)) throw e;
    await permission.connection(fk.fromConnection, "write");
  }
}

export function bothEndsReadable(readable: "all" | Set<string>) {
  return (fk: Ends) => readable === "all" || (readable.has(fk.fromConnection) && readable.has(fk.toConnection));
}
