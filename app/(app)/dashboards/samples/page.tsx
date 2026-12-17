"use client";

import { useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { BookOpen, Check, Copy, LayoutGrid, Sparkles, Terminal, Upload } from "lucide-react";
import { toast } from "sonner";
import type { BlockSpec } from "@/lib/types";
import { config } from "@/config/client";
import { copyText } from "@/lib/clipboard";
import { createQuerySchema } from "@/hooks/query-schema";
import { usePermission } from "@/hooks/permission";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { ALL_VISUALIZATION_EXAMPLES, CLAUDE_SKILL_CONTENT, IDE_DASHBOARD_PROMPT, type VisualizationCategory } from "./sample-data";

const TABS = ["visualizations", "ide-prompt", "claude-skill"] as const;
type ReferenceTab = (typeof TABS)[number];

const useReferenceTabParam = createQuerySchema({ tab: z.enum(TABS).default("visualizations") });

const CATEGORY_TABS: { id: VisualizationCategory; label: string }[] = [
  { id: "all", label: "All (16)" },
  { id: "kpi", label: "KPI & Gauges (2)" },
  { id: "axis", label: "Time & Axis Charts (7)" },
  { id: "part", label: "Part-to-Whole & Matrix (3)" },
  { id: "operational", label: "Tables, Kanban, Gallery, Record (4)" },
];

function CopyButton({ text, label = "Copy", size = "sm" }: { text: string; label?: string; size?: "xs" | "sm" }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    const ok = await copyText(text);
    if (ok) {
      setCopied(true);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopied(false), 1800);
    } else {
      toast.error("Could not copy to clipboard");
    }
  };
  return (
    <Button variant="secondary" size={size} onClick={handleCopy}>
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? "Copied" : label}
    </Button>
  );
}

export default function DashboardReferencePage() {
  const { canEdit } = usePermission();
  const [{ tab }, setTabParam] = useReferenceTabParam();
  const [vizCategory, setVizCategory] = useState<VisualizationCategory>("all");

  const visibleVisualizations =
    vizCategory === "all" ? ALL_VISUALIZATION_EXAMPLES : ALL_VISUALIZATION_EXAMPLES.filter((v) => v.category === vizCategory);

  return (
    <div className="container mx-auto space-y-5 pb-10">
      <Breadcrumbs
        items={[{ label: "Home", link: "/" }, { label: "Dashboards", link: "/dashboards" }, { label: "Visualizations & prompts" }]}
      />

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold mb-1 flex items-center gap-2">
            <LayoutGrid className="size-4.5" /> Visualizations, IDE Prompt &amp; Claude Skill
          </h1>
          <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
            Explore every chart and view type Lizard supports, or copy the IDE prompt and Claude Skill to generate importable dashboards.
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {config.features.ai && (
              <Button variant="secondary" size="sm" nativeButton={false} render={<Link href="/dashboards/generate" />}>
                <Sparkles className="size-3.5" /> Generate with AI
              </Button>
            )}
            <Button size="sm" nativeButton={false} render={<Link href="/dashboards/import" />}>
              <Upload className="size-3.5" /> Import dashboard
            </Button>
          </div>
        )}
      </div>

      <Tabs value={tab} onValueChange={(next) => setTabParam({ tab: next as ReferenceTab })}>
        <TabsList>
          <TabsTrigger value="visualizations">
            <LayoutGrid className="size-3.5" /> All 16 Visualizations
          </TabsTrigger>
          <TabsTrigger value="ide-prompt">
            <Terminal className="size-3.5" /> IDE Prompt
          </TabsTrigger>
          <TabsTrigger value="claude-skill">
            <BookOpen className="size-3.5" /> Claude Skill
          </TabsTrigger>
        </TabsList>

        <TabsContent value="visualizations" className="space-y-4 pt-3">
          <div className="flex flex-wrap gap-1.5">
            {CATEGORY_TABS.map((cat) => (
              <Chip key={cat.id} active={vizCategory === cat.id} onClick={() => setVizCategory(cat.id)}>
                {cat.label}
              </Chip>
            ))}
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {visibleVisualizations.map((viz) => {
              const previewSpec: BlockSpec = { ...viz.spec, linkTo: undefined };
              return (
                <Card key={viz.id} className="overflow-hidden">
                  <CardContent className="p-4 flex flex-col gap-3 h-full">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-[14px] font-semibold">{viz.title}</h3>
                        <span className="tag" style={{ fontSize: 10 }}>
                          {viz.spec.view.kind === "chart" ? viz.spec.view.chartType : viz.spec.view.kind}
                        </span>
                      </div>
                      <p className="text-[12px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
                        {viz.description}
                      </p>
                    </div>

                    <div className="panel p-2.5 h-60 overflow-hidden">
                      <BlockRenderer spec={previewSpec} result={viz.result} height="100%" />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] pt-1 border-t border-border">
                      <span className="code truncate" style={{ color: "var(--muted-foreground-faint)" }}>
                        {viz.fieldsSummary}
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {viz.interactions.map((item) => (
                          <span key={item} className="tag" style={{ fontSize: 10 }}>
                            {item}
                          </span>
                        ))}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </TabsContent>

        <TabsContent value="ide-prompt" className="space-y-4 pt-3">
          <Card>
            <CardContent className="p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold flex items-center gap-1.5">
                    <Terminal className="size-4" /> Copy-Paste IDE Analysis Prompt
                  </h2>
                  <p className="text-[12.5px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
                    Paste this prompt into your IDE assistant inside any project repo to analyze your schemas and generate an importable{" "}
                    <code className="code">lizard-dashboard.json</code> file. Also saved at{" "}
                    <code className="code">docs/lizard-dashboard-ide-prompt.md</code>.
                  </p>
                </div>
                <CopyButton text={IDE_DASHBOARD_PROMPT} label="Copy IDE prompt" />
              </div>
              <pre
                className="code text-[11.5px] p-3 rounded-lg border overflow-auto max-h-[65vh] whitespace-pre-wrap scrollbar-thin"
                style={{ background: "var(--background)", borderColor: "var(--border)" }}
              >
                {IDE_DASHBOARD_PROMPT}
              </pre>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="claude-skill" className="space-y-4 pt-3">
          <Card>
            <CardContent className="p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold flex items-center gap-1.5">
                    <BookOpen className="size-4" /> Claude Skill (<code className="code">.claude/skills/lizard-dashboard/SKILL.md</code>)
                  </h2>
                  <p className="text-[12.5px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
                    Complete reference for dashboard creation methods and Lizard&apos;s <code className="code">DashboardExport</code>{" "}
                    <code className="code">version: 1</code> import structure.
                  </p>
                </div>
                <CopyButton text={CLAUDE_SKILL_CONTENT} label="Copy Claude skill" />
              </div>
              <pre
                className="code text-[11.5px] p-3 rounded-lg border overflow-auto max-h-[65vh] whitespace-pre-wrap scrollbar-thin"
                style={{ background: "var(--background)", borderColor: "var(--border)" }}
              >
                {CLAUDE_SKILL_CONTENT}
              </pre>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
