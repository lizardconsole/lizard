import { redirect } from "next/navigation";

type Params = { params: Promise<{ id: string }> };

export default async function DirectConnectionCleanupRedirect({ params }: Params) {
  const { id } = await params;
  redirect(`/settings/cleanup?connection=${encodeURIComponent(id)}`);
}
