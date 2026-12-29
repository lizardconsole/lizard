"use client";

import { useId, useState } from "react";
import { CalendarDays } from "lucide-react";
import {
  DATE_PRESETS,
  TIME_PRESETS,
  isDateMath,
  joinDateAndTime,
  resolveTimeRange,
  splitDateAndTime,
  timeRangeLabel,
  toCalendarTimeRange,
  toTimeRange,
  type DatePreset,
  type TimeRange,
} from "@/lib/date";
import { PickerPanel } from "@/components/picker-panel";
import { Input } from "@/components/ui/input";
import { TimeInput } from "@/components/ui/time-input";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface RangeEndFieldProps {
  label: string;
  date: string;
  time: string;
  includeTime: boolean;
  emptyHint: string;
  onDateChange(value: string): void;
  onTimeChange(value: string): void;
}

function RangeEndField({ label, date, time, includeTime, emptyHint, onDateChange, onTimeChange }: RangeEndFieldProps) {
  const id = useId();
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <div className="flex items-center gap-2">
        <Input id={id} type="date" className="w-40 flex-1" value={date} onChange={(e) => onDateChange(e.target.value)} />
        {includeTime && <TimeInput value={time} disabled={!date} emptyHint={emptyHint} onChange={onTimeChange} />}
      </div>
    </div>
  );
}

function rangeText(from: string, to: string): string {
  if (from && to) return timeRangeLabel({ from, to }) ?? `${from} - ${to}`;
  if (from) return `From ${from}`;
  if (to) return `Until ${to}`;
  return "Pick a range";
}

export interface CalendarRangePickerProps {
  id?: string | undefined;
  from: string;
  to: string;
  includeTime: boolean;
  requireBothEnds?: boolean;
  onChange(patch: TimeRange): void;
  triggerClassName?: string;
}

export function CalendarRangePicker({
  id,
  from,
  to,
  includeTime,
  requireBothEnds = true,
  onChange,
  triggerClassName,
}: CalendarRangePickerProps) {
  const [open, setOpen] = useState(false);
  const [draftFromDate, setDraftFromDate] = useState("");
  const [draftFromTime, setDraftFromTime] = useState("");
  const [draftToDate, setDraftToDate] = useState("");
  const [draftToTime, setDraftToTime] = useState("");
  const text = rangeText(from, to);
  const canApply = requireBothEnds ? !!draftFromDate && !!draftToDate : !!draftFromDate || !!draftToDate;

  function openChange(next: boolean) {
    if (next) {
      const resolved = resolveTimeRange({ from, to });
      const [fromDate, fromTime] = splitDateAndTime(resolved.from);
      const [toDate, toTime] = splitDateAndTime(resolved.to);
      setDraftFromDate(fromDate);
      setDraftFromTime(isDateMath(from) ? "" : fromTime);
      setDraftToDate(toDate);
      setDraftToTime(isDateMath(to) ? "" : toTime);
    }
    setOpen(next);
  }

  function pick(range: TimeRange) {
    onChange(range);
    setOpen(false);
  }

  function apply() {
    pick({ from: joinDateAndTime(draftFromDate, draftFromTime), to: joinDateAndTime(draftToDate, draftToTime) });
  }

  function presetRange(preset: DatePreset): TimeRange {
    return includeTime ? toTimeRange(preset.range) : toCalendarTimeRange(preset.range);
  }

  return (
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger
        id={id}
        aria-description={id ? text : undefined}
        render={
          <Button
            variant="secondary"
            size="sm"
            className={cn(
              "justify-start gap-1.5 border-input px-2.5 font-normal dark:border-input",
              !from && !to && "text-muted-foreground",
              triggerClassName,
            )}
          >
            <CalendarDays className="size-3.5 text-muted-foreground" />
            {text}
          </Button>
        }
      />
      <PopoverContent className="w-auto p-0" align="start">
        <PickerPanel
          presets={(includeTime ? TIME_PRESETS : DATE_PRESETS).map((preset) => {
            const range = presetRange(preset);
            return {
              label: preset.label,
              active: range.from === from && range.to === to,
              onSelect: () => pick(range),
            };
          })}
        >
          <p className="text-[13px] font-medium">Absolute range</p>
          <RangeEndField
            label="From"
            date={draftFromDate}
            time={draftFromTime}
            includeTime={includeTime}
            emptyHint="start of day"
            onDateChange={setDraftFromDate}
            onTimeChange={setDraftFromTime}
          />
          <RangeEndField
            label="To"
            date={draftToDate}
            time={draftToTime}
            includeTime={includeTime}
            emptyHint="end of day"
            onDateChange={setDraftToDate}
            onTimeChange={setDraftToTime}
          />
          <Button size="sm" className="self-start" disabled={!canApply} onClick={apply}>
            Apply range
          </Button>
        </PickerPanel>
      </PopoverContent>
    </Popover>
  );
}
