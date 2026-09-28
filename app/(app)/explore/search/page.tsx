import type { Metadata } from "next";
import { SearchTab } from "../search-tab";

export const metadata: Metadata = { title: "Search" };

export default function ExploreSearchPage() {
  return <SearchTab />;
}
