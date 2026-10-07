import { redirect } from "next/navigation";

interface SettingsIndexProps {
  searchParams?: Promise<Record<string, string | string[]>>;
}

export default async function SettingsIndex({ searchParams }: SettingsIndexProps) {
  const sp = searchParams ? await searchParams : {};
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(sp ?? {})) {
    if (Array.isArray(v)) {
      for (const item of v) qs.append(k, item);
    } else if (v) {
      qs.set(k, v);
    }
  }
  const qStr = qs.toString();
  redirect(`/settings/connections${qStr ? `?${qStr}` : ""}`);
}
