import type { Metadata } from "next";
import { SqlTab } from "./sql-tab";

export const metadata: Metadata = { title: "SQL" };

export default function ExploreSqlPage() {
  return <SqlTab />;
}
