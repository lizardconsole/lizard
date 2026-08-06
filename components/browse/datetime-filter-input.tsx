"use client";

// A date with an optional time, for filtering a timestamp column.
//
// Replaces a single `datetime-local` input, which forced a time on every
// filter: to ask for "orders on the 2nd" you had to invent a time, and
// whichever one you picked matched almost nothing, because a timestamp
// equality only hits rows stored at exactly that instant.
//
// Leaving the time empty is meaningful here, not lazy — it says "the whole
// day", and the value is stored without a time so the SQL builder can read
// that intent and choose the right bounds (see lib/data/filters.ts). The two
// halves have to agree: this component's contract is that a value is either
// "YYYY-MM-DD" or "YYYY-MM-DD HH:mm".
import { cn } from "@/lib/utils";
import { joinDateAndTime, splitDateAndTime } from "@/lib/day-bounds";
import { Input } from "@/components/ui/input";
import { TimeInput } from "@/components/ui/time-input";

export interface DateTimeFilterInputProps {
  value: string;
  onChange: (value: string) => void;
  /** What an empty time means for this bound — see TimeInput's emptyHint. */
  emptyTimeHint?: string;
  className?: string;
}

export function DateTimeFilterInput({ value, onChange, emptyTimeHint, className }: DateTimeFilterInputProps) {
  const [date, time] = splitDateAndTime(value);

  return (
    <div className={cn("flex min-w-0 flex-1 items-center gap-1", className)}>
      <Input
        type="date"
        // Grows with the row instead of sitting at a fixed width — a filter
        // row that stretches shouldn't leave its inputs stranded at the left.
        className="min-w-30 flex-1"
        value={date}
        onChange={(e) => onChange(joinDateAndTime(e.target.value, time))}
      />
      <TimeInput
        value={time}
        // Without a date there is nothing for a time to qualify, and a
        // time-only filter has no meaning.
        disabled={!date}
        emptyHint={emptyTimeHint}
        onChange={(next) => onChange(joinDateAndTime(date, next))}
      />
    </div>
  );
}
