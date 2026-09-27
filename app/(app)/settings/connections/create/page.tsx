import type { Metadata } from "next";
import { CreateConnectionClient } from "./create-connection-client";

export const metadata: Metadata = { title: "Add connection" };

export default function CreateConnectionPage() {
  return <CreateConnectionClient />;
}
