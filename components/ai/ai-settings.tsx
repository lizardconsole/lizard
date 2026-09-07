"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { usePref } from "@/hooks/use-pref";
import { config } from "@/config/client";

export interface AiSettingsValue {
  autoDetectRelations: boolean;
  maxExplorationSteps: number;
  temperature: number;
}

export type PartialAiSettings<T extends AiSettingsValue> = Omit<T, keyof AiSettingsValue> & Partial<AiSettingsValue>;

export interface AiSettingsProps<T extends AiSettingsValue> {
  prefKey: string;
  defaults?: PartialAiSettings<T>;
  onChange: (value: T) => void;
  explorationStepsCeiling?: number;
  className?: string;
  children?: (value: T, onChange: (value: T) => void) => ReactNode;
}

export function AiSettings<T extends AiSettingsValue = AiSettingsValue>({
  prefKey,
  defaults,
  onChange,
  explorationStepsCeiling = config.AI_MAX_EXPLORATION_STEPS_CEILING,
  className,
  children,
}: AiSettingsProps<T>) {
  const [draggedSteps, setDraggedSteps] = useState<number | null>(null);
  const [draggedTemperature, setDraggedTemperature] = useState<number | null>(null);
  const [stored, setStored] = usePref<PartialAiSettings<T>>(prefKey, (defaults ?? {}) as PartialAiSettings<T>);

  const autoDetectRelations = stored.autoDetectRelations ?? false;
  const defaultTemperature = autoDetectRelations ? config.AI_TEMPERATURE_DEFAULT : 0;
  const settings = {
    ...stored,
    autoDetectRelations,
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
          <label className="flex items-center gap-2 text-[12.5px] select-none cursor-pointer">
            <Switch
              checked={settings.autoDetectRelations}
              onCheckedChange={(checked) => update({ ...settings, autoDetectRelations: checked })}
            />
            Guess relations
          </label>
          {children?.(settings, update)}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[12.5px] font-medium">
              <span>Exploration steps</span>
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
            <p className="text-[11.5px]" style={{ color: "var(--muted-foreground)" }}>
              Steps the AI can spend exploring the schema before settling on a plan. Raise for a wide prompt, lower to
              fail fast on a narrow one.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[12.5px] font-medium">
              <span>Temperature</span>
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
            <p className="text-[11.5px]" style={{ color: "var(--muted-foreground)" }}>
              How much randomness the model uses. Lower is more deterministic and repeatable; higher allows more varied
              answers.
            </p>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
