"use client";

// Every hand-rolled "row of Chips as a radio/checkbox group" in the app
// duplicated the same active-state/toggle logic, and none of them accounted
// for the option list actually being large (tags across a fleet, every
// connection, every column on a wide table) — they just `flex-wrap`ped
// forever. One component, both selection shapes (typed via a discriminated
// `multiple` prop rather than two components, since the toggle/active logic
// is otherwise identical), and a filter box + bounded scroll region that
// only appears once the list is big enough to need it.
import { useState } from "react";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

interface ChipSelectBaseProps<T> {
  items: T[];
  getKey: (item: T) => string;
  // Defaults to the item itself — fine for `items: string[]`, required for
  // anything else.
  getLabel?: (item: T) => React.ReactNode;
  getTitle?: (item: T, active: boolean) => string | undefined;
  className?: string;
  // Past this many items, a filter box appears above the chips and the row
  // becomes a bounded, scrollable strip instead of wrapping indefinitely.
  filterThreshold?: number;
  scrollOnMobile?: boolean;
}

type ChipSelectProps<T> =
  | (ChipSelectBaseProps<T> & {
      multiple: true;
      value: T[];
      onChange: (next: T[]) => void;
    })
  | (ChipSelectBaseProps<T> & {
      multiple?: false;
      value: T | null;
      onChange: (next: T | null) => void;
      // Clicking the active chip again clears the selection — off for a
      // required single-choice control (e.g. sort direction).
      clearable?: boolean;
    });

const DEFAULT_FILTER_THRESHOLD = 12;

export function ChipSelect<T>(props: ChipSelectProps<T>) {
  const {
    items,
    getKey,
    getLabel = (item: T) => String(item),
    getTitle,
    className,
    filterThreshold = DEFAULT_FILTER_THRESHOLD,
    scrollOnMobile = false,
  } = props;
  const [filter, setFilter] = useState("");

  const isActive = (item: T): boolean =>
    props.multiple
      ? props.value.some((v) => getKey(v) === getKey(item))
      : props.value != null && getKey(props.value) === getKey(item);

  const toggle = (item: T) => {
    if (props.multiple) {
      const exists = props.value.some((v) => getKey(v) === getKey(item));
      props.onChange(exists ? props.value.filter((v) => getKey(v) !== getKey(item)) : [...props.value, item]);
    } else {
      const active = isActive(item);
      props.onChange(active && props.clearable !== false ? null : item);
    }
  };

  const q = filter.trim().toLowerCase();
  const visible = q ? items.filter((item) => String(getLabel(item)).toLowerCase().includes(q)) : items;
  const bounded = items.length > filterThreshold;

  return (
    <div className={className}>
      {bounded && (
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={`Filter ${items.length}…`}
          className={cn("mb-1.5 h-7 text-[12.5px]", scrollOnMobile && "max-sm:hidden")}
        />
      )}
      <div
        className={cn(
          "flex flex-wrap content-start gap-1",
          scrollOnMobile && "max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:scrollbar-thin max-sm:*:shrink-0",
          bounded && "max-h-40 overflow-y-auto scrollbar-thin",
        )}
      >
        {visible.length === 0 && (
          <p className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
            No matches.
          </p>
        )}
        {visible.map((item) => {
          const active = isActive(item);
          return (
            <Chip key={getKey(item)} active={active} title={getTitle?.(item, active)} onClick={() => toggle(item)}>
              {getLabel(item)}
            </Chip>
          );
        })}
      </div>
    </div>
  );
}
