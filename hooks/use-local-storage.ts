"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { produce, type Draft } from "immer";
import type { Infer } from "@/lib/zod";

export interface CreateLocalStorageOptions<T> {
  key?: string | undefined;
  default?: T | undefined;
}

export interface UseLocalStorageOptions {
  key?: string | undefined;
}

export type LocalStorageUpdate<T> =
  T | (T extends Record<string, unknown> ? Partial<T> : never) | ((draft: Draft<T>) => void | T);

export interface LocalStorageSetter<T> {
  (update: LocalStorageUpdate<T>): void;
  reset: () => void;
  remove: () => void;
}

export interface UseLocalStorageStore<T> {
  (optionsOrKey?: string | UseLocalStorageOptions): [T, LocalStorageSetter<T>];
  schema: z.ZodType<T>;
  key: string | undefined;
  getDefault: () => T;
  getSnapshot: (keyOverride?: string) => T;
  setSnapshot: (update: LocalStorageUpdate<T>, keyOverride?: string) => T;
  clear: (keyOverride?: string) => void;
  remove: (keyOverride?: string) => void;
}

// Global in-memory listener map for syncing components within the same tab
const listenersByKey = new Map<string, Set<() => void>>();

function emitChange(key: string) {
  const set = listenersByKey.get(key);
  if (set) {
    for (const listener of set) {
      try {
        listener();
      } catch {}
    }
  }
}

function subscribeKey(key: string, listener: () => void): () => void {
  let set = listenersByKey.get(key);
  if (!set) {
    set = new Set();
    listenersByKey.set(key, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) {
      listenersByKey.delete(key);
    }
  };
}

function isZodSchema(value: unknown): value is z.ZodTypeAny {
  return (
    value instanceof z.ZodType || (typeof value === "object" && value !== null && ("_def" in value || "_zod" in value))
  );
}

function computeDefault<T>(
  schema: z.ZodType<T>,
  schemaOrShape: z.ZodTypeAny | z.ZodRawShape,
  customDefault?: T | undefined,
): T {
  if (customDefault !== undefined) return customDefault;

  const parsedUndefined = schema.safeParse(undefined);
  if (parsedUndefined.success) return parsedUndefined.data;

  if (schema instanceof z.ZodObject) {
    const parsedEmpty = schema.safeParse({});
    if (parsedEmpty.success) return parsedEmpty.data as unknown as T;
  }

  if (!isZodSchema(schemaOrShape)) {
    const fallback: Record<string, unknown> = {};
    for (const [k, field] of Object.entries(schemaOrShape)) {
      if (isZodSchema(field)) {
        const res = field.safeParse(undefined);
        fallback[k] = res.success ? res.data : undefined;
      }
    }
    return fallback as unknown as T;
  }

  return undefined as unknown as T;
}

function parseStored<T>(raw: string | null, schema: z.ZodType<T>, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  try {
    const json = JSON.parse(raw);
    const parsed = schema.safeParse(json);
    if (parsed.success) return parsed.data;

    // Salvage partially valid objects if schema is a ZodObject
    if (schema instanceof z.ZodObject && typeof json === "object" && json !== null && !Array.isArray(json)) {
      const issues = parsed.error.issues;
      const badKeys = new Set(issues.map((i) => String(i.path[0])));
      const repaired: Record<string, unknown> = { ...(json as Record<string, unknown>) };
      for (const badKey of badKeys) {
        delete repaired[badKey];
        if (typeof fallback === "object" && fallback !== null && badKey in fallback) {
          repaired[badKey] = (fallback as Record<string, unknown>)[badKey];
        }
      }
      const retry = schema.safeParse(repaired);
      if (retry.success) return retry.data as unknown as T;
    }

    return fallback;
  } catch {
    return fallback;
  }
}

function resolveNextValue<T>(prev: T, update: LocalStorageUpdate<T>, isObjectSchema: boolean): T {
  if (typeof update === "function") {
    return produce(prev, (draft) => {
      const result = (update as (d: Draft<T>) => void | T)(draft);
      if (result !== undefined) {
        return result as Draft<T>;
      }
      return undefined;
    });
  }

  if (
    isObjectSchema &&
    typeof update === "object" &&
    update !== null &&
    !Array.isArray(update) &&
    typeof prev === "object" &&
    prev !== null &&
    !Array.isArray(prev)
  ) {
    return { ...prev, ...update };
  }

  return update as T;
}

function readRaw(key: string): string | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: unknown): boolean {
  if (typeof window === "undefined" || !window.localStorage) return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    emitChange(key);
    return true;
  } catch {
    return false;
  }
}

function removeRaw(key: string): boolean {
  if (typeof window === "undefined" || !window.localStorage) return false;
  try {
    window.localStorage.removeItem(key);
    emitChange(key);
    return true;
  } catch {
    return false;
  }
}

// Overload 1: key + Shape
export function createLocalStorage<Shape extends z.ZodRawShape>(
  key: string,
  shape: Shape,
  options?: CreateLocalStorageOptions<Infer<Shape>>,
): UseLocalStorageStore<Infer<Shape>>;

// Overload 2: key + Schema
export function createLocalStorage<Schema extends z.ZodTypeAny>(
  key: string,
  schema: Schema,
  options?: CreateLocalStorageOptions<z.infer<Schema>>,
): UseLocalStorageStore<z.infer<Schema>>;

// Overload 3: Shape only
export function createLocalStorage<Shape extends z.ZodRawShape>(
  shape: Shape,
  options?: CreateLocalStorageOptions<Infer<Shape>>,
): UseLocalStorageStore<Infer<Shape>>;

// Overload 4: Schema only
export function createLocalStorage<Schema extends z.ZodTypeAny>(
  schema: Schema,
  options?: CreateLocalStorageOptions<z.infer<Schema>>,
): UseLocalStorageStore<z.infer<Schema>>;

// Implementation
export function createLocalStorage<T>(
  arg1: string | z.ZodTypeAny | z.ZodRawShape,
  arg2?: z.ZodTypeAny | z.ZodRawShape | CreateLocalStorageOptions<T>,
  arg3?: CreateLocalStorageOptions<T>,
): UseLocalStorageStore<T> {
  const hasKey = typeof arg1 === "string";
  const defaultKey: string | undefined = hasKey ? arg1 : (arg2 as CreateLocalStorageOptions<T> | undefined)?.key;
  const schemaOrShape: z.ZodTypeAny | z.ZodRawShape = hasKey
    ? (arg2 as z.ZodTypeAny | z.ZodRawShape)
    : (arg1 as z.ZodTypeAny | z.ZodRawShape);
  const options: CreateLocalStorageOptions<T> | undefined = hasKey
    ? arg3
    : (arg2 as CreateLocalStorageOptions<T> | undefined);

  const isObjectSchema = !isZodSchema(schemaOrShape) || schemaOrShape instanceof z.ZodObject;
  const schema: z.ZodType<T> = isZodSchema(schemaOrShape)
    ? (schemaOrShape as unknown as z.ZodType<T>)
    : (z.object(schemaOrShape as z.ZodRawShape) as unknown as z.ZodType<T>);

  const defaultValue: T = computeDefault(schema, schemaOrShape, options?.default);

  function getSnapshot(keyOverride?: string): T {
    const targetKey = keyOverride ?? defaultKey;
    if (!targetKey) return defaultValue;
    const raw = readRaw(targetKey);
    return parseStored(raw, schema, defaultValue);
  }

  function setSnapshot(update: LocalStorageUpdate<T>, keyOverride?: string): T {
    const targetKey = keyOverride ?? defaultKey;
    const prev = getSnapshot(targetKey);
    const resolved = resolveNextValue(prev, update, isObjectSchema);
    const parsed = schema.safeParse(resolved);
    const nextValue = parsed.success ? (parsed.data as T) : resolved;
    if (targetKey) {
      writeRaw(targetKey, nextValue);
    }
    return nextValue;
  }

  function clear(keyOverride?: string): void {
    const targetKey = keyOverride ?? defaultKey;
    if (targetKey) {
      removeRaw(targetKey);
    }
  }

  function useStore(optionsOrKey?: string | UseLocalStorageOptions): [T, LocalStorageSetter<T>] {
    const activeKey = typeof optionsOrKey === "string" ? optionsOrKey : (optionsOrKey?.key ?? defaultKey);

    const [state, setState] = useState<T>(() => {
      if (!activeKey) return defaultValue;
      const raw = readRaw(activeKey);
      return parseStored(raw, schema, defaultValue);
    });

    useEffect(() => {
      if (!activeKey) return;
      const current = parseStored(readRaw(activeKey), schema, defaultValue);
      setState(current);

      const unsubscribe = subscribeKey(activeKey, () => {
        const updated = parseStored(readRaw(activeKey), schema, defaultValue);
        setState(updated);
      });

      const onStorage = (e: StorageEvent) => {
        if (e.key === activeKey) {
          const updated = parseStored(readRaw(activeKey), schema, defaultValue);
          setState(updated);
        }
      };

      if (typeof window !== "undefined") {
        window.addEventListener("storage", onStorage);
      }
      return () => {
        unsubscribe();
        if (typeof window !== "undefined") {
          window.removeEventListener("storage", onStorage);
        }
      };
    }, [activeKey]);

    const set = useCallback(
      (update: LocalStorageUpdate<T>) => {
        setState((prev) => {
          const resolved = resolveNextValue(prev, update, isObjectSchema);
          const parsed = schema.safeParse(resolved);
          const nextValue = parsed.success ? (parsed.data as T) : resolved;
          if (activeKey) {
            writeRaw(activeKey, nextValue);
          }
          return nextValue;
        });
      },
      [activeKey],
    );

    const reset = useCallback(() => {
      if (activeKey) {
        writeRaw(activeKey, defaultValue);
      }
      setState(defaultValue);
    }, [activeKey]);

    const remove = useCallback(() => {
      if (activeKey) {
        removeRaw(activeKey);
      }
      setState(defaultValue);
    }, [activeKey]);

    const setter = useMemo(() => {
      const s = set as LocalStorageSetter<T>;
      s.reset = reset;
      s.remove = remove;
      return s;
    }, [set, reset, remove]);

    return [state, setter];
  }

  useStore.schema = schema;
  useStore.key = defaultKey;
  useStore.getDefault = () => defaultValue;
  useStore.getSnapshot = getSnapshot;
  useStore.setSnapshot = setSnapshot;
  useStore.clear = clear;
  useStore.remove = clear;

  return useStore as UseLocalStorageStore<T>;
}

export const createLocalStorageSchema = createLocalStorage;

export function useLocalStorage<T>(key: string, defaultValue: T): [T, (value: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === "undefined" || !window.localStorage) return defaultValue;
    try {
      const stored = window.localStorage.getItem(key);
      return stored === null ? defaultValue : (JSON.parse(stored) as T);
    } catch {
      return defaultValue;
    }
  });

  useEffect(() => {
    const onSync = () => {
      try {
        const stored = window.localStorage.getItem(key);
        setValue(stored === null ? defaultValue : (JSON.parse(stored) as T));
      } catch {
        setValue(defaultValue);
      }
    };
    const unsubscribe = subscribeKey(key, onSync);
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) onSync();
    };
    if (typeof window !== "undefined") {
      window.addEventListener("storage", onStorage);
    }
    return () => {
      unsubscribe();
      if (typeof window !== "undefined") {
        window.removeEventListener("storage", onStorage);
      }
    };
  }, [key, defaultValue]);

  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const resolved = typeof next === "function" ? (next as (prev: T) => T)(prev) : next;
        try {
          window.localStorage.setItem(key, JSON.stringify(resolved));
          emitChange(key);
        } catch {}
        return resolved;
      });
    },
    [key],
  );

  return [value, set];
}
