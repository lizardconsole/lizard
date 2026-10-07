import type { IdParams, ParamsProps } from "@/lib/types/route";
import { redirect } from "next/navigation";

type Params = ParamsProps<IdParams>;

export default async function DirectConnectionCleanupRedirect({ params }: Params) {
  const { id } = await params;
  redirect(`/settings/cleanup?connection=${encodeURIComponent(id)}`);
}
