export interface ValueOption<V, L = string> {
  value: V;
  label: L;
}

export interface EnabledOptions {
  enabled?: boolean;
}

export interface NumberBounds {
  min?: number;
  max?: number;
}

export interface ColumnPair {
  from: string;
  to: string;
}
