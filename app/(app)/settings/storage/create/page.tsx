import type { Metadata } from "next";
import { StorageForm } from "../storage-form";

export const metadata: Metadata = { title: "New storage" };

export default function Page() {
  return <StorageForm />;
}
