"use client";

import { useState, type ReactNode } from "react";
import { Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { config } from "@/config/client";

export interface AiSettingsValue {
  autoDetectRelations: boolean;
  maxExplorationSteps: number;
  temperature: number;
}

export interface AiSettingsPopoverProps<T extends AiSettingsValue> {
  value: T;
  onChange: (value: T) => void;
  explorationStepsCeiling?: number;
  className?: string;
  children?: (value: T, onChange: (value: T) => void) => ReactNode;
}

export function AiSettingsPopover<T extends AiSettingsValue>({
  value,
  onChange,
  explorationStepsCeiling = config.AI_MAX_EXPLORATION_STEPS_CEILING,
  className,
  children,
}: AiSettingsPopoverProps<T>) {
  const [draggedSteps, setDraggedSteps] = useState<number | null>(null);
  const [draggedTemperature, setDraggedTemperature] = useState<number | null>(null);
  const shownSteps = draggedSteps ?? Math.min(value.maxExplorationSteps, explorationStepsCeiling);
  const shownTemperature = draggedTemperature ?? value.temperature;

  return (
    <Popover>
      <PopoverTrigger render={<Button variant="secondary" size="sm" className={className} />}>
        <Settings2 className="size-3.5" /> Additional settings
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <div className="flex flex-col gap-3">
          <label className="flex items-center gap-2 text-[12.5px] select-none cursor-pointer">
            <Switch
              checked={value.autoDetectRelations}
              onCheckedChange={(checked) => onChange({ ...value, autoDetectRelations: checked })}
            />
            Guess relations
          </label>
          {children?.(value, onChange)}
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
                onChange({ ...value, maxExplorationSteps: Array.isArray(v) ? v[0] : v });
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
                onChange({ ...value, temperature: Array.isArray(v) ? v[0] : v });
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
