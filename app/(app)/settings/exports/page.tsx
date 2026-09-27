import type { Metadata } from "next";
import { ExportsTab } from "../exports-tab";

export const metadata: Metadata = { title: "Exports" };

export default function Page() {
  return <ExportsTab />;
}
