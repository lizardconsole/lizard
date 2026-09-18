"use client";

import type { RelationshipSample } from "@/lib/types";
import { Badge } from "@/components/ui/badge";

export interface MatchBadgeProps {
  sample: RelationshipSample | null;
}

export function MatchBadge({ sample }: MatchBadgeProps) {
  if (!sample) return null;
  const percent = sample.sampled === 0 ? 0 : Math.round((sample.matched / sample.sampled) * 100);
  return (
    <Badge
      variant="secondary"
      className="shrink-0"
      title={`${sample.matched} of ${sample.sampled} sampled rows resolved`}
    >
      {percent}% matched
    </Badge>
  );
}
