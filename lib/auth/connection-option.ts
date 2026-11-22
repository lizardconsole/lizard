import type { User } from "@/lib/auth/store";
import { permission } from "@/lib/auth/permission";
import { getConnectionOption, toConnectionOption, type ConnectionOption } from "@/lib/metadata/connection";

export async function loadConnectionOption(user: User, name: string): Promise<ConnectionOption | null> {
  const row = await getConnectionOption(name);
  if (!row || !(await permission.can.read(user, row.id))) return null;
  return toConnectionOption(row, await permission.can.write(user, row.id));
}
