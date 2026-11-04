import type { Metadata } from "next";
import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ViewPage } from "./view-page";

export const metadata: Metadata = { title: "View" };

export default async function SavedViewPage({ params }: ParamsProps<IdParams>) {
  const { id } = await params;
  return <ViewPage id={id} />;
}
