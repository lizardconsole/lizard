"use client";

import { useState } from "react";
import { Clock3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TimeInput } from "@/components/ui/time-input";
import { cn } from "@/lib/utils";

export interface TimeRangePickerProps {
  from: string;
  to: string;
  requireBothEnds?: boolean;
  onChange: (patch: { from: string; to: string }) => void;
  triggerClassName?: string;
}

export function TimeRangePicker({
  from,
  to,
  requireBothEnds = true,
  onChange,
  triggerClassName,
}: TimeRangePickerProps) {
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState("");
  const [draftTo, setDraftTo] = useState("");

  function handleOpenChange(next: boolean) {
    if (next) {
      setDraftFrom(from);
      setDraftTo(to);
    }
    setOpen(next);
  }

  function apply() {
    onChange({ from: draftFrom, to: draftTo });
    setOpen(false);
  }

  const label = from && to ? `${from} - ${to}` : from ? `From ${from}` : to ? `Until ${to}` : "Pick a time range";

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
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
            <Clock3 className="size-3.5 text-muted-foreground" />
            {label}
          </Button>
        }
      />
      <PopoverContent className="w-auto p-3" align="start">
        <div className="flex items-end gap-3">
          <label className="space-y-1 text-xs">
            <span className="label">From</span>
            <TimeInput value={draftFrom} onChange={setDraftFrom} emptyHint="Start time" />
          </label>
          <label className="space-y-1 text-xs">
            <span className="label">To</span>
            <TimeInput value={draftTo} onChange={setDraftTo} emptyHint="End time" />
          </label>
          <Button
            size="sm"
            disabled={requireBothEnds ? !draftFrom || !draftTo : !draftFrom && !draftTo}
            onClick={apply}
          >
            Apply
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
