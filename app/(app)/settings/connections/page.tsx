import type { Metadata } from "next";
import { ConnectionsTab } from "./connections-tab";

export const metadata: Metadata = { title: "Connections" };

export default function Page() {
  return <ConnectionsTab />;
}
