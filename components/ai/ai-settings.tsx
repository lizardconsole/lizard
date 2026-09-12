"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Info, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { usePref } from "@/hooks/use-pref";
import { config } from "@/config/client";

export interface AiSettingsValue {
  autoDetectRelations: boolean;
  expandScope: boolean;
  maxExplorationSteps: number;
  temperature: number;
}

export type PartialAiSettings<T extends AiSettingsValue> = Omit<T, keyof AiSettingsValue> & Partial<AiSettingsValue>;

export type AiSettingsControl = "autoDetectRelations" | "expandScope" | "maxExplorationSteps" | "temperature";

const ALL_CONTROLS: Set<AiSettingsControl> = new Set([
  "autoDetectRelations",
  "expandScope",
  "maxExplorationSteps",
  "temperature",
]);

export interface AiSettingsProps<T extends AiSettingsValue> {
  prefKey: string;
  defaults?: PartialAiSettings<T>;
  onChange: (value: T) => void;
  explorationStepsCeiling?: number;
  controls?: Set<AiSettingsControl>;
  className?: string;
  children?: (value: T, onChange: (value: T) => void) => ReactNode;
}

export function AiSettings<T extends AiSettingsValue = AiSettingsValue>({
  prefKey,
  defaults,
  onChange,
  explorationStepsCeiling = config.AI_MAX_EXPLORATION_STEPS_CEILING,
  controls = ALL_CONTROLS,
  className,
  children,
}: AiSettingsProps<T>) {
  const [draggedSteps, setDraggedSteps] = useState<number | null>(null);
  const [draggedTemperature, setDraggedTemperature] = useState<number | null>(null);
  const [stored, setStored] = usePref<PartialAiSettings<T>>(prefKey, (defaults ?? {}) as PartialAiSettings<T>);

  const autoDetectRelations = stored.autoDetectRelations ?? false;
  const expandScope = stored.expandScope ?? false;
  const defaultTemperature = autoDetectRelations ? config.AI_TEMPERATURE_DEFAULT : 0;
  const settings = {
    ...stored,
    autoDetectRelations,
    expandScope,
    maxExplorationSteps: stored.maxExplorationSteps ?? config.AI_MAX_EXPLORATION_STEPS,
    temperature: stored.temperature ?? defaultTemperature,
  } as T;

  const update = (next: T) => {
    setStored({
      ...next,
      temperature: next.temperature === defaultTemperature ? undefined : next.temperature,
    } as PartialAiSettings<T>);
    onChange(next);
  };

  const latest = useRef({ settings, onChange });
  latest.current = { settings, onChange };
  const notify = JSON.stringify(settings);
  useEffect(() => {
    latest.current.onChange(latest.current.settings);
  }, [notify]);

  const shownSteps = draggedSteps ?? Math.min(settings.maxExplorationSteps, explorationStepsCeiling);
  const shownTemperature = draggedTemperature ?? settings.temperature;

  return (
    <Popover>
      <PopoverTrigger render={<Button variant="secondary" size="sm" className={className} />}>
        <Settings2 className="size-3.5" /> Additional settings
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <div className="flex flex-col gap-3">
          {controls.has("autoDetectRelations") && (
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-[12.5px] select-none cursor-pointer flex-1">
                <Switch
                  checked={settings.autoDetectRelations}
                  onCheckedChange={(checked) => update({ ...settings, autoDetectRelations: checked })}
                />
                Guess relations
              </label>
              <Tooltip>
                <TooltipTrigger
                  delay={0}
                  render={
                    <span className="text-muted-foreground hover:text-foreground cursor-help p-0.5 inline-flex items-center transition-colors" />
                  }
                >
                  <Info className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="left" className="max-w-60 text-[11.5px] p-2.5 flex-col items-start gap-1">
                  <span className="font-semibold text-background">Guess relations</span>
                  <span className="text-background/85 leading-normal">
                    Permits the AI to test and hypothesize unconstrained table joins based on matching column names.
                  </span>
                </TooltipContent>
              </Tooltip>
            </div>
          )}
          {controls.has("expandScope") && (
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 text-[12.5px] select-none cursor-pointer flex-1">
                <Switch
                  checked={settings.expandScope}
                  onCheckedChange={(checked) => update({ ...settings, expandScope: checked })}
                />
                Expand scope
              </label>
              <Tooltip>
                <TooltipTrigger
                  delay={0}
                  render={
                    <span className="text-muted-foreground hover:text-foreground cursor-help p-0.5 inline-flex items-center transition-colors" />
                  }
                >
                  <Info className="size-3.5" />
                </TooltipTrigger>
                <TooltipContent side="left" className="max-w-60 text-[11.5px] p-2.5 flex-col items-start gap-1">
                  <span className="font-semibold text-background">Expand scope</span>
                  <span className="text-background/85 leading-normal">
                    Allows the AI to dynamically discover and include unselected connections when linked by virtual
                    relationships.
                  </span>
                </TooltipContent>
              </Tooltip>
            </div>
          )}
          {children?.(settings, update)}
          {controls.has("maxExplorationSteps") && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12.5px] font-medium">
                <div className="flex items-center gap-1.5">
                  <span>Exploration steps</span>
                  <Tooltip>
                    <TooltipTrigger
                      delay={0}
                      render={
                        <span className="text-muted-foreground hover:text-foreground cursor-help p-0.5 inline-flex items-center transition-colors" />
                      }
                    >
                      <Info className="size-3.5" />
                    </TooltipTrigger>
                    <TooltipContent side="left" className="max-w-60 text-[11.5px] p-2.5 flex-col items-start gap-1">
                      <span className="font-semibold text-background">Exploration steps</span>
                      <span className="text-background/85 leading-normal">
                        Steps the AI can spend exploring the schema before settling on a plan. Raise for a wide prompt,
                        lower to fail fast on a narrow one.
                      </span>
                    </TooltipContent>
                  </Tooltip>
                </div>
                <span className="tag" style={{ fontSize: 10 }}>
                  {shownSteps}
                </span>
              </div>
              <Slider
                min={4}
                max={explorationStepsCeiling}
                step={1}
                value={[shownSteps]}
                onValueChange={(v) => setDraggedSteps(Array.isArray(v) ? v[0] : v)}
                onValueCommitted={(v) => {
                  setDraggedSteps(null);
                  update({ ...settings, maxExplorationSteps: Array.isArray(v) ? v[0] : v });
                }}
              />
            </div>
          )}
          {controls.has("temperature") && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between text-[12.5px] font-medium">
                <div className="flex items-center gap-1.5">
                  <span>Temperature</span>
                  <Tooltip>
                    <TooltipTrigger
                      delay={0}
                      render={
                        <span className="text-muted-foreground hover:text-foreground cursor-help p-0.5 inline-flex items-center transition-colors" />
                      }
                    >
                      <Info className="size-3.5" />
                    </TooltipTrigger>
                    <TooltipContent side="left" className="max-w-60 text-[11.5px] p-2.5 flex-col items-start gap-1">
                      <span className="font-semibold text-background">Temperature</span>
                      <span className="text-background/85 leading-normal">
                        How much randomness the model uses. Lower is more deterministic and repeatable; higher allows
                        more varied answers.
                      </span>
                    </TooltipContent>
                  </Tooltip>
                </div>
                <span className="tag" style={{ fontSize: 10 }}>
                  {shownTemperature.toFixed(2)}
                </span>
              </div>
              <Slider
                min={0}
                max={1}
                step={0.05}
                value={[shownTemperature]}
                onValueChange={(v) => setDraggedTemperature(Array.isArray(v) ? v[0] : v)}
                onValueCommitted={(v) => {
                  setDraggedTemperature(null);
                  update({ ...settings, temperature: Array.isArray(v) ? v[0] : v });
                }}
              />
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
