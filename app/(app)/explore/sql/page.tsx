import type { Metadata } from "next";
import { SqlPage } from "./sql-page";

export const metadata: Metadata = { title: "SQL" };

export default function ExploreSqlPage() {
  return <SqlPage />;
}
