import type { Metadata } from "next";
import { SavedViewsList } from "./saved-views-list";

export const metadata: Metadata = { title: "Views" };

export default function ViewsPage() {
  return <SavedViewsList />;
}
