import { ok } from "@/lib/api";
import { handler, createBody } from "@/lib/handler";
import { addVirtualFk, listVirtualFks } from "@/lib/metadata/store";
import { requireUser, requireConnectionAccess } from "@/lib/auth/session";
import { readableConnectionIds } from "@/lib/auth/store";
import { vfkSchema } from "./schema";
import { requireBothEnds, bothEndsReadable } from "./access";

export const GET = handler(async function GET() {
  const user = await requireUser();
  return listVirtualFks().filter(bothEndsReadable(readableConnectionIds(user)));
});

const getBody = createBody(vfkSchema);

export const POST = handler.schema(getBody, async function POST(_req, body) {
  await requireBothEnds(body);
  await requireConnectionAccess(body.fromConnection, "write");
  return ok(addVirtualFk(body), { status: 201 });
});
