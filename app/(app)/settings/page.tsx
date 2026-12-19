import { redirect } from "next/navigation";
import { search } from "@/lib/query-string";

interface SettingsIndexProps {
  searchParams?: Promise<Record<string, string | string[]>>;
}

export default async function SettingsIndex({ searchParams }: SettingsIndexProps) {
  const sp = searchParams ? await searchParams : {};
  redirect(`/settings/connections${search(sp)}`);
}
