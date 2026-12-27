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

export interface DescriptionSettingsValue {
  describeAll: boolean;
}

export const DESCRIPTION_DEFAULTS: DescriptionSettingsValue = {
  describeAll: false,
};

export interface RelationshipSettingsValue {
  sampleRows: number;
  minMatchPercent: number;
}

export const RELATIONSHIP_LIMITS = {
  sampleRows: { min: 1, max: 10_000 },
  minMatchPercent: { min: 0, max: 100 },
} as const;

export const RELATIONSHIP_DEFAULTS: RelationshipSettingsValue = {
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

export function normalizeRelationshipSettings(stored: Partial<RelationshipSettingsValue> | null): RelationshipSettingsValue {
  return {
    sampleRows: inRange(stored?.sampleRows, RELATIONSHIP_LIMITS.sampleRows) ?? RELATIONSHIP_DEFAULTS.sampleRows,
    minMatchPercent: inRange(stored?.minMatchPercent, RELATIONSHIP_LIMITS.minMatchPercent) ?? RELATIONSHIP_DEFAULTS.minMatchPercent,
  };
}
