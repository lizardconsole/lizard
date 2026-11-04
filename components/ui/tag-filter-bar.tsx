import { Button } from "@/components/button";
import { ChipSelect } from "@/components/ui/chip-select";
import { cn } from "@/lib/utils";

interface TagFilterBarProps {
  tags: string[];
  value: string[];
  onChange(next: string[]): void;
  className?: string;
}

export function TagFilterBar({ tags, value, onChange, className }: TagFilterBarProps) {
  if (tags.length === 0) return null;
  return (
    <div className={cn("flex items-start gap-2 mb-4", className)}>
      <span className="text-[12.5px] shrink-0 leading-7" style={{ color: "var(--muted-foreground)" }}>
        Filter by tag
      </span>
      <ChipSelect
        multiple
        items={tags}
        getKey={(t) => t}
        getTitle={(t, active) => (active ? `Stop filtering by ${t}` : `Filter to ${t}`)}
        value={value}
        onChange={onChange}
        className="flex-1 min-w-0"
        scrollOnMobile
        filterThreshold={Infinity}
      />
      <Button
        variant="ghost"
        size="sm"
        className={cn("shrink-0", value.length === 0 && "invisible")}
        aria-hidden={value.length === 0}
        tabIndex={value.length === 0 ? -1 : undefined}
        onClick={() => onChange([])}
      >
        Clear
      </Button>
    </div>
  );
}
