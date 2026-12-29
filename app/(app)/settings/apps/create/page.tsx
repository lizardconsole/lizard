import type { Metadata } from "next";
import { AppForm } from "../app-form";

export const metadata: Metadata = { title: "New app" };

export default function Page() {
  return <AppForm />;
}
