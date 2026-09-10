"use client";

import { useId, useState } from "react";
import { CalendarDays } from "lucide-react";
import { DATE_PRESETS, TIME_PRESETS, resolvePreset, type DatePreset } from "@/lib/date-presets";
import { Input } from "@/components/ui/input";
import { TimeInput } from "@/components/ui/time-input";
import { joinDateAndTime, splitDateAndTime } from "@/lib/day-bounds";
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

function PresetButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      className="text-left text-[12.5px] px-2.5 py-1.5 rounded-md transition-colors cursor-pointer hover:bg-accent"
      onClick={onClick}
    >
      {label}
    </button>
  );
}

export interface DateRangePickerProps {
  from: string;
  to: string;
  includeTime?: boolean;
  requireBothEnds?: boolean;
  onChange: (patch: { from: string; to: string }) => void;
  triggerClassName?: string;
}

export function DateRangePicker({
  from,
  to,
  includeTime = false,
  requireBothEnds = true,
  onChange,
  triggerClassName,
}: DateRangePickerProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [draftFromDate, setDraftFromDate] = useState("");
  const [draftFromTime, setDraftFromTime] = useState("");
  const [draftToDate, setDraftToDate] = useState("");
  const [draftToTime, setDraftToTime] = useState("");

  const openChange = (next: boolean) => {
    if (next) {
      const [fromDate, fromTime] = splitDateAndTime(from);
      const [toDate, toTime] = splitDateAndTime(to);
      setDraftFromDate(fromDate);
      setDraftFromTime(fromTime);
      setDraftToDate(toDate);
      setDraftToTime(toTime);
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

  // A preset names a single deliberate range — unlike manual calendar
  // clicks, it commits immediately and closes rather than waiting for Apply.
  const applyPreset = (preset: DatePreset) => {
    onChange(resolvePreset(preset));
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
            {from && to ? `${from} - ${to}` : from ? `From ${from}` : to ? `Until ${to}` : "Pick a range"}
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
          </div>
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
        </div>
      </PopoverContent>
    </Popover>
  );
}
