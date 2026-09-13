"use client";

import { cn } from "@/lib/utils";
import { joinDateAndTime, splitDateAndTime } from "@/lib/day-bounds";
import { Input } from "@/components/ui/input";
import { TimeInput } from "@/components/ui/time-input";

export interface DateTimeFilterInputProps {
  value: string;
  onChange: (value: string) => void;
  emptyTimeHint?: string;
  className?: string;
}

export function DateTimeFilterInput({ value, onChange, emptyTimeHint, className }: DateTimeFilterInputProps) {
  const [date, time] = splitDateAndTime(value);

  return (
    <div className={cn("flex min-w-0 flex-1 items-center gap-1", className)}>
      <Input
        type="date"
        className="min-w-30 flex-1"
        value={date}
        onChange={(e) => onChange(joinDateAndTime(e.target.value, time))}
      />
      <TimeInput
        value={time}
        disabled={!date}
        emptyHint={emptyTimeHint}
        onChange={(next) => onChange(joinDateAndTime(date, next))}
      />
    </div>
  );
}
