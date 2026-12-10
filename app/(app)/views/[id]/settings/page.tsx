import type { Metadata } from "next";
import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ViewSettings } from "./view-settings";

export const metadata: Metadata = { title: "View settings" };

export default async function ViewSettingsPage({ params }: ParamsProps<IdParams>) {
  const { id } = await params;
  return <ViewSettings id={id} />;
}
