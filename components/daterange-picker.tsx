"use client";

import { useId, useState } from "react";
import { CalendarDays, SlidersHorizontal } from "lucide-react";
import {
  DATE_PRESETS,
  TIME_PRESETS,
  resolveTimeRange,
  timeRangeLabel,
  toCalendarTimeRange,
  toTimeRange,
  type DatePreset,
} from "@/lib/date-presets";
import { Input } from "@/components/ui/input";
import { TimeInput } from "@/components/ui/time-input";
import { joinDateAndTime, splitDateAndTime } from "@/lib/day-bounds";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

function PresetButton({ label, onClick, active = false }: { label: string; onClick: () => void; active?: boolean }) {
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

export interface CalendarRangePickerProps {
  from: string;
  to: string;
  includeTime: boolean;
  requireBothEnds?: boolean;
  onChange: (patch: { from: string; to: string }) => void;
  triggerClassName?: string;
}

export function CalendarRangePicker({
  from,
  to,
  includeTime,
  requireBothEnds = true,
  onChange,
  triggerClassName,
}: CalendarRangePickerProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [draftFromDate, setDraftFromDate] = useState("");
  const [draftFromTime, setDraftFromTime] = useState("");
  const [draftToDate, setDraftToDate] = useState("");
  const [draftToTime, setDraftToTime] = useState("");
  const relativeLabel = from && to ? timeRangeLabel({ from, to }) : null;
  const [custom, setCustom] = useState(relativeLabel === null);

  const openChange = (next: boolean) => {
    if (next) {
      const resolved = resolveTimeRange({ from, to });
      const [fromDate, fromTime] = splitDateAndTime(resolved.from);
      const [toDate, toTime] = splitDateAndTime(resolved.to);
      setDraftFromDate(fromDate);
      setDraftFromTime(fromTime);
      setDraftToDate(toDate);
      setDraftToTime(toTime);
      setCustom(relativeLabel === null);
    }
    setOpen(next);
  };

  const apply = () => {
    onChange({
      from: draftFromDate ? joinDateAndTime(draftFromDate, draftFromTime) : "",
      to: draftToDate ? joinDateAndTime(draftToDate, draftToTime) : "",
    });
    setOpen(false);
  };

  const applyPreset = (preset: DatePreset) => {
    onChange(includeTime ? toTimeRange(preset.range) : toCalendarTimeRange(preset.range));
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger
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
            {relativeLabel ??
              (from && to ? `${from} - ${to}` : from ? `From ${from}` : to ? `Until ${to}` : "Pick a range")}
          </Button>
        }
      />
      <PopoverContent className="w-auto p-0" align="start">
        <div className="flex">
          <div
            className="flex flex-col gap-0.5 p-2 w-40 shrink-0 max-h-80 overflow-y-auto scrollbar-thin"
            style={{ borderRight: "1px solid var(--border)" }}
          >
            {(includeTime ? TIME_PRESETS : DATE_PRESETS).map((p) => (
              <PresetButton key={p.label} label={p.label} onClick={() => applyPreset(p)} />
            ))}
            <div className="mt-1 pt-1" style={{ borderTop: "1px solid var(--border)" }}>
              <button
                type="button"
                className={cn(
                  "flex w-full items-center gap-1.5 text-left text-[12.5px] px-2.5 py-1.5 rounded-md transition-colors cursor-pointer hover:bg-accent",
                  custom && "bg-accent font-medium",
                )}
                onClick={() => setCustom(true)}
              >
                <SlidersHorizontal className="size-3.5 text-muted-foreground" />
                Custom range
              </button>
            </div>
          </div>
          {custom && (
            <div className="flex flex-col gap-3 p-3 w-80">
              <div>
                <label className="label" htmlFor={`${id}-from`}>
                  From
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    id={`${id}-from`}
                    type="date"
                    className="flex-1 min-w-0"
                    value={draftFromDate}
                    onChange={(e) => setDraftFromDate(e.target.value)}
                  />
                  {includeTime && (
                    <TimeInput
                      value={draftFromTime}
                      disabled={!draftFromDate}
                      emptyHint="start of day"
                      onChange={setDraftFromTime}
                    />
                  )}
                </div>
              </div>
              <div>
                <label className="label" htmlFor={`${id}-to`}>
                  To
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    id={`${id}-to`}
                    type="date"
                    className="flex-1 min-w-0"
                    value={draftToDate}
                    onChange={(e) => setDraftToDate(e.target.value)}
                  />
                  {includeTime && (
                    <TimeInput
                      value={draftToTime}
                      disabled={!draftToDate}
                      emptyHint="end of day"
                      onChange={setDraftToTime}
                    />
                  )}
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  disabled={requireBothEnds ? !draftFromDate || !draftToDate : !draftFromDate && !draftToDate}
                  onClick={apply}
                >
                  Apply
                </Button>
              </div>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
