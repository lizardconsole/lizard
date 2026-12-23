import { z } from "zod";
import { ok } from "@/lib/api";
import { handler, createBody, createSearchParams } from "@/lib/handler";
import { addVirtualFk, listVirtualFksForConnection } from "@/lib/metadata/store";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { vfkSchema } from "./schema";
import { requireEditAccess, bothEndsReadable } from "./access";

const getSearch = createSearchParams({ connectionId: z.string() });

export const GET = handler(getSearch, async function GET(_req, { connectionId }) {
  const user = await permission();
  const fks = await listVirtualFksForConnection(connectionId);
  return fks.filter(bothEndsReadable(await readableConnectionIds(user)));
});

const getBody = createBody(vfkSchema);

export const POST = handler(getBody, async function POST(_req, body) {
  await requireEditAccess(body);
  return ok(await addVirtualFk(body), { status: 201 });
});
