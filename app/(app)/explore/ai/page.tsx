import { redirect } from "next/navigation";

// Ask AI moved out from under Explore into its own full-page destination.
// Keep this as a redirect for old bookmarks/links rather than a 404.
export default function ExploreAiPage() {
  redirect("/ai");
}
