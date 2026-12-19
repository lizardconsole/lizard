import type { Metadata } from "next";
import { StorageList } from "./storage-list";

export const metadata: Metadata = { title: "Storage" };

export default function Page() {
  return <StorageList />;
}
