import { canRead, canWrite } from "@/lib/auth/store";
import type { User } from "@/lib/auth/store";
import { getConnectionOption } from "@/lib/metadata/store";
import { toConnectionOption, type ConnectionOption } from "@/lib/metadata/connection-option";

export async function loadConnectionOption(user: User, name: string): Promise<ConnectionOption | null> {
  const row = await getConnectionOption(name);
  if (!row || !(await canRead(user, row.id))) return null;
  return toConnectionOption(row, await canWrite(user, row.id));
}
