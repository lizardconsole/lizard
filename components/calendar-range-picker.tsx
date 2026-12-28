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
import { Input } from "@/components/ui/input";
import { TimeInput } from "@/components/ui/time-input";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface PresetButtonProps {
  label: string;
  onClick(): void;
  active?: boolean;
}

export function PresetButton({ label, onClick, active = false }: PresetButtonProps) {
  return (
    <button
      type="button"
      className={cn(
        "text-left text-[12.5px] px-2.5 py-1.5 rounded-md transition-colors cursor-pointer hover:bg-accent",
        active && "bg-accent font-medium",
      )}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

interface PresetListProps {
  includeTime: boolean;
  onSelect(preset: DatePreset): void;
}

function PresetList({ includeTime, onSelect }: PresetListProps) {
  return (
    <div
      className="flex flex-col gap-0.5 p-2 w-40 shrink-0 max-h-64 overflow-y-auto scrollbar-thin"
      style={{ borderRight: "1px solid var(--border)" }}
    >
      {(includeTime ? TIME_PRESETS : DATE_PRESETS).map((p) => (
        <PresetButton key={p.label} label={p.label} onClick={() => onSelect(p)} />
      ))}
    </div>
  );
}

interface DateRangeFieldsProps {
  fromDate: string;
  fromTime: string;
  toDate: string;
  toTime: string;
  includeTime: boolean;
  requireBothEnds: boolean;
  onFromDateChange(value: string): void;
  onFromTimeChange(value: string): void;
  onToDateChange(value: string): void;
  onToTimeChange(value: string): void;
  onApply(): void;
}

function DateRangeFields({
  fromDate,
  fromTime,
  toDate,
  toTime,
  includeTime,
  requireBothEnds,
  onFromDateChange,
  onFromTimeChange,
  onToDateChange,
  onToTimeChange,
  onApply,
}: DateRangeFieldsProps) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2 p-2.5 w-80">
      <div>
        <label className="label" htmlFor={`${id}-from`}>
          From
        </label>
        <div className="flex items-center gap-2">
          <Input
            id={`${id}-from`}
            type="date"
            className="flex-1 min-w-0"
            value={fromDate}
            onChange={(e) => onFromDateChange(e.target.value)}
          />
          {includeTime && <TimeInput value={fromTime} disabled={!fromDate} emptyHint="start of day" onChange={onFromTimeChange} />}
        </div>
      </div>
      <div>
        <label className="label" htmlFor={`${id}-to`}>
          To
        </label>
        <div className="flex items-center gap-2">
          <Input id={`${id}-to`} type="date" className="flex-1 min-w-0" value={toDate} onChange={(e) => onToDateChange(e.target.value)} />
          {includeTime && <TimeInput value={toTime} disabled={!toDate} emptyHint="end of day" onChange={onToTimeChange} />}
        </div>
      </div>
      <div className="flex justify-end">
        <Button size="sm" disabled={requireBothEnds ? !fromDate || !toDate : !fromDate && !toDate} onClick={onApply}>
          Apply
        </Button>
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

  function apply() {
    onChange({
      from: draftFromDate ? joinDateAndTime(draftFromDate, draftFromTime) : "",
      to: draftToDate ? joinDateAndTime(draftToDate, draftToTime) : "",
    });
    setOpen(false);
  }

  function applyPreset(preset: DatePreset) {
    onChange(includeTime ? toTimeRange(preset.range) : toCalendarTimeRange(preset.range));
    setOpen(false);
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
        <div className="flex">
          <PresetList includeTime={includeTime} onSelect={applyPreset} />
          <DateRangeFields
            fromDate={draftFromDate}
            fromTime={draftFromTime}
            toDate={draftToDate}
            toTime={draftToTime}
            includeTime={includeTime}
            requireBothEnds={requireBothEnds}
            onFromDateChange={setDraftFromDate}
            onFromTimeChange={setDraftFromTime}
            onToDateChange={setDraftToDate}
            onToTimeChange={setDraftToTime}
            onApply={apply}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
}
