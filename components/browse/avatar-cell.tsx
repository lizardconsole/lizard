import { User } from "lucide-react";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";

export interface AvatarCellProps {
  value: unknown;
  className?: string;
  size?: "sm" | "md" | "lg";
}

const fallbackIcon = (
  <User className="size-3 group-data-[size=default]/avatar:size-4 group-data-[size=lg]/avatar:size-5" />
);

export function AvatarCell({ value, className, size = "sm" }: AvatarCellProps) {
  const text = String(value || "").trim();

  // Map size prop: sm -> sm, md -> default, lg -> lg
  const mappedSize = size === "md" ? "default" : size;

  if (!text) {
    return (
      <Avatar size={mappedSize} className={className}>
        <AvatarFallback>{fallbackIcon}</AvatarFallback>
      </Avatar>
    );
  }

  const isUrl = text.startsWith("http://") || text.startsWith("https://") || text.startsWith("/");

  if (isUrl) {
    return (
      <Avatar size={mappedSize} className={className}>
        <AvatarImage src={text} alt="Avatar" />
        <AvatarFallback>{fallbackIcon}</AvatarFallback>
      </Avatar>
    );
  }

  const initials = text
    .split(/\s+/)
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <Avatar size={mappedSize} className={className}>
      <AvatarFallback className={initials ? "bg-primary/10 text-primary font-bold" : undefined}>
        {initials || fallbackIcon}
      </AvatarFallback>
    </Avatar>
  );
}
