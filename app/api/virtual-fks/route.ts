import { ok } from "@/lib/api";
import { handler, createBody } from "@/lib/handler";
import { addVirtualFk, listVirtualFks } from "@/lib/metadata/store";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { vfkSchema } from "./schema";
import { requireBothEnds, bothEndsReadable } from "./access";

export const GET = handler(async function GET() {
  const user = await permission();
  return (await listVirtualFks()).filter(bothEndsReadable(await readableConnectionIds(user)));
});

const getBody = createBody(vfkSchema);

export const POST = handler.schema(getBody, async function POST(_req, body) {
  await requireBothEnds(body);
  await permission.connection(body.fromConnection, "write");
  return ok(await addVirtualFk(body), { status: 201 });
});
