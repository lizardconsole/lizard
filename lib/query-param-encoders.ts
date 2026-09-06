import type { QueryParamType } from "./query-string";

export type ParamValue<T> = T extends typeof Boolean
  ? boolean
  : T extends typeof Number
    ? number
    : T extends typeof Array
      ? string[]
      : string;

interface Codec<V> {
  decode(raw: string[]): V;
  encode(value: V): string[] | null;
}

const CODECS = new Map<QueryParamType, Codec<unknown>>([
  [Boolean, { decode: (raw) => raw[0] === "true", encode: (value) => (value ? ["true"] : null) }],
  [
    Number,
    {
      decode: (raw) => Number(raw[0]) || 0,
      encode: (value) => (Number.isFinite(value as number) && value !== 0 ? [String(value)] : null),
    },
  ],
  [Array, { decode: (raw) => raw, encode: (value) => ((value as string[])?.length ? (value as string[]) : null) }],
]);

const STRING_CODEC: Codec<unknown> = {
  decode: (raw) => raw[0] ?? "",
  encode: (value) => (value ? [String(value)] : null),
};

function codecFor(type: QueryParamType | undefined): Codec<unknown> {
  return (type && CODECS.get(type)) || STRING_CODEC;
}

export function decode<T extends QueryParamType | undefined>(type: T, raw: string[]): ParamValue<T> {
  return codecFor(type).decode(raw) as ParamValue<T>;
}

export function encode(type: QueryParamType | undefined, value: unknown): string[] | null {
  return codecFor(type).encode(value);
}

export function rawEquals(value: string[] | null | undefined, urlValues: string[]): boolean {
  const a = value ?? [];
  return a.length === urlValues.length && a.every((v, i) => v === urlValues[i]);
}
