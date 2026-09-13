import { Button } from "@/components/button";
import { ChipSelect } from "@/components/ui/chip-select";
import { cn } from "@/lib/utils";

interface TagFilterBarProps {
  tags: string[];
  value: string[];
  onChange: (next: string[]) => void;
  className?: string;
}

export function TagFilterBar({ tags, value, onChange, className }: TagFilterBarProps) {
  if (tags.length === 0) return null;
  return (
    <div className={cn("flex items-center gap-2 mb-4", className)}>
      <span className="text-[12.5px] shrink-0" style={{ color: "var(--muted-foreground)" }}>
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
      {value.length > 0 && (
        <Button variant="ghost" size="sm" className="shrink-0" onClick={() => onChange([])}>
          Clear
        </Button>
      )}
    </div>
  );
}
