"use client";

import type { IdParams } from "@/lib/types/route";
import { useParams } from "next/navigation";
import { StorageForm } from "../storage-form";

export default function Page() {
  const { id } = useParams<IdParams>();
  return <StorageForm id={id} />;
}
