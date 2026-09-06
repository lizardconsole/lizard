import { redirect } from "next/navigation";

// Every internal link now points straight at /settings/connections (see
// sidebar.tsx, app/page.tsx, command-palette.tsx) — this only exists so a
// bare /settings (typed URL, old bookmark) still lands somewhere.
export default async function SettingsIndex({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[]>>;
}) {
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
