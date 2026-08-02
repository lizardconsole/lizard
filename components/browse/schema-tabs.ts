// The sections of a table's schema page — rendered by both the page's tab bar
// and the sidebar's table menu. Ordered as what the database declares, then how
// this app presents it.
import { Columns3, LayoutGrid, Link2, Network, Settings2, ShieldCheck, type LucideIcon } from "lucide-react";
import type { SchemaTab } from "@/components/browse/use-schema-param";

export interface SchemaTabDef {
  seg: SchemaTab;
  label: string;
  icon: LucideIcon;
  // Has an /edit twin.
  editable: boolean;
  // That editor has its own Save/Cancel, so the header must not offer a second,
  // unlabelled way out that would silently discard the draft.
  draft?: boolean;
}

export const SCHEMA_TABS: SchemaTabDef[] = [
  { seg: "columns", label: "Columns", icon: Columns3, editable: true, draft: true },
  { seg: "constraints", label: "Constraints", icon: ShieldCheck, editable: false },
  { seg: "relationships", label: "Relationships", icon: Link2, editable: true },
  { seg: "graph", label: "Graph", icon: Network, editable: false },
  { seg: "settings", label: "Settings", icon: Settings2, editable: true, draft: true },
  { seg: "views", label: "Views", icon: LayoutGrid, editable: false },
];
