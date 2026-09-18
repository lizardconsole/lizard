export interface LabelSettingsValue {
  relabelAll: boolean;
  temperature: number;
}

export const LABEL_LIMITS = {
  temperature: { min: 0, max: 1 },
} as const;

export const LABEL_DEFAULTS: LabelSettingsValue = {
  relabelAll: false,
  temperature: 0.2,
};

export interface RelationshipSettingsValue {
  relationshipSteps: number;
  sampleRows: number;
  minMatchPercent: number;
}

export const RELATIONSHIP_LIMITS = {
  relationshipSteps: { min: 1, max: 12 },
  sampleRows: { min: 1, max: 10_000 },
  minMatchPercent: { min: 0, max: 100 },
} as const;

export const RELATIONSHIP_DEFAULTS: RelationshipSettingsValue = {
  relationshipSteps: 2,
  sampleRows: 500,
  minMatchPercent: 50,
};

function inRange(value: unknown, { min, max }: { min: number; max: number }): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.trunc(value);
  return rounded < min || rounded > max ? null : rounded;
}

export function normalizeLabelSettings(stored: Partial<LabelSettingsValue> | null): LabelSettingsValue {
  return {
    relabelAll: Boolean(stored?.relabelAll ?? LABEL_DEFAULTS.relabelAll),
    temperature:
      typeof stored?.temperature === "number" &&
      stored.temperature >= LABEL_LIMITS.temperature.min &&
      stored.temperature <= LABEL_LIMITS.temperature.max
        ? stored.temperature
        : LABEL_DEFAULTS.temperature,
  };
}

export function normalizeRelationshipSettings(
  stored: Partial<RelationshipSettingsValue> | null,
): RelationshipSettingsValue {
  return {
    relationshipSteps:
      inRange(stored?.relationshipSteps, RELATIONSHIP_LIMITS.relationshipSteps) ??
      RELATIONSHIP_DEFAULTS.relationshipSteps,
    sampleRows: inRange(stored?.sampleRows, RELATIONSHIP_LIMITS.sampleRows) ?? RELATIONSHIP_DEFAULTS.sampleRows,
    minMatchPercent:
      inRange(stored?.minMatchPercent, RELATIONSHIP_LIMITS.minMatchPercent) ?? RELATIONSHIP_DEFAULTS.minMatchPercent,
  };
}
