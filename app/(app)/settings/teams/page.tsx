import type { Metadata } from "next";
import { TeamsTab } from "../teams-tab";

export const metadata: Metadata = { title: "Teams" };

export default function Page() {
  return <TeamsTab />;
}
