"use client";

import { useState } from "react";
import { CalendarDays, X } from "lucide-react";
import { DAY_PRESETS, isDateMath, joinDateAndTime, MOMENT_PRESETS, momentLabel, resolveMoment, splitDateAndTime } from "@/lib/date";
import { PickerPanel } from "@/components/picker-panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TimeInput } from "@/components/ui/time-input";
import { cn } from "@/lib/utils";

export interface DatePickerProps {
  id?: string | undefined;
  value: string;
  includeTime: boolean;
  onChange(value: string): void;
  className?: string;
}

export function DatePicker({ id, value, includeTime, onChange, className }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const text = value ? momentLabel(value) : "Pick a date";

  function openChange(next: boolean) {
    if (next) {
      const [currentDate, currentTime] = splitDateAndTime(resolveMoment(value));
      setDate(currentDate);
      setTime(isDateMath(value) ? "" : currentTime);
    }
    setOpen(next);
  }

  function pick(next: string) {
    onChange(next);
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={openChange}>
      <InputGroup className={cn("h-7 w-auto", className)}>
        <PopoverTrigger
          id={id}
          aria-description={id ? text : undefined}
          render={
            <button
              type="button"
              data-slot="input-group-control"
              className={cn(
                "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[12.5px] whitespace-nowrap outline-none",
                !value && "text-muted-foreground",
              )}
            >
              <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
              {text}
            </button>
          }
        />
        {value && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton size="icon-xs" aria-label="Clear" onClick={() => onChange("")}>
              <X className="pointer-events-none" />
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
      <PopoverContent className="w-auto p-0" align="start">
        <PickerPanel
          stacked
          presets={(includeTime ? MOMENT_PRESETS : DAY_PRESETS).map((preset) => ({
            label: preset.label,
            active: preset.value === value,
            onSelect: () => pick(preset.value),
          }))}
        >
          <div className="flex items-center gap-2">
            <Input
              type="date"
              aria-label="Date"
              className="w-36 flex-1"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            {includeTime && <TimeInput value={time} disabled={!date} emptyHint="start of day" onChange={setTime} />}
            <Button size="sm" disabled={!date} onClick={() => pick(joinDateAndTime(date, includeTime ? time : ""))}>
              Apply
            </Button>
          </div>
        </PickerPanel>
      </PopoverContent>
    </Popover>
  );
}
