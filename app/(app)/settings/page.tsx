import { redirect } from "next/navigation";

// Every internal link now points straight at /settings/connections (see
// sidebar.tsx, app/page.tsx, command-palette.tsx) — this only exists so a
// bare /settings (typed URL, old bookmark) still lands somewhere.
export default function SettingsIndex() {
  redirect("/settings/connections");
}
