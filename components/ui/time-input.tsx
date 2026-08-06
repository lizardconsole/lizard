"use client";

// A time field that can be emptied again.
//
// Both places that take an optional time — the table filter builder and the
// dashboard date-range picker — need the same thing: an empty time is
// meaningful (it says "the whole day"), so getting back to empty has to be a
// real affordance. Native time inputs are poor at that: several browsers
// refuse to clear the last component once one is set, and the clear that some
// do offer is a tiny UA-styled widget that differs per browser.
//
// So the clear is ours, and it lives *inside* the field's border rather than
// beside it. As a separate button it read as another control in the row —
// easy to mistake for the destructive "remove condition" X sitting a few
// pixels further along. Inside, it's unmistakably part of this field, and the
// row keeps one visual element per value.
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";

export interface TimeInputProps {
  /** "HH:mm", or "" for none. */
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /**
   * What leaving this empty means — "start of day", "whole day". Shown as the
   * placeholder and folded into the clear button's tooltip, so the meaning of
   * empty is stated where the choice is made rather than in help text.
   */
  emptyHint?: string;
  className?: string;
}

export function TimeInput({ value, onChange, disabled = false, emptyHint, className }: TimeInputProps) {
  const clearable = !!value && !disabled;

  return (
    <InputGroup
      className={cn(
        // Sized to the content, not padded out: a 12-hour "12:31 PM" plus the
        // browser's clock, and one more slot when the clear is present. Any
        // wider and the clock strands against the right border with dead space
        // between it and the text, which reads as a misplaced icon rather than
        // a roomy field.
        "shrink-0",
        clearable ? "w-34" : "w-29",
        className,
      )}
    >
      <InputGroupInput
        type="time"
        // pr-0 cancels the right padding InputGroup adds whenever an
        // inline-end addon is present. That padding exists to keep text clear
        // of the addon, but a time input's text is fixed-width and its right
        // edge is the browser's own clock button — the padding just opened a
        // gap between that clock and our clear.
        // className="pr-0"
        disabled={disabled}
        title={emptyHint}
        placeholder={emptyHint}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {clearable && (
        <InputGroupAddon align="inline-end" className="-ml-2">
          <InputGroupButton
            size="icon-xs"
            title={emptyHint ? `Clear time (${emptyHint})` : "Clear time"}
            aria-label="Clear time"
            onClick={() => onChange("")}
          >
            <X />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
