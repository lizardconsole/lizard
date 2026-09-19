"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { produce, type Draft } from "immer";
import { isPlainObject } from "@/lib/utils";

export interface CreateLocalStorageOptions<T> {
  default?: T | undefined;
}

export type LocalStorageUpdate<T> =
  T | (T extends Record<string, unknown> ? Partial<T> : never) | ((draft: Draft<T>) => void | T);

export interface LocalStorageSetter<T> {
  (update: LocalStorageUpdate<T>): void;
  reset: () => void;
  remove: () => void;
}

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

function computeDefault<T>(schema: z.ZodType<T>, customDefault?: T | undefined): T {
  if (customDefault !== undefined) return customDefault;

  const parsedUndefined = schema.safeParse(undefined);
  if (parsedUndefined.success) return parsedUndefined.data;

  if (schema instanceof z.ZodObject) {
    const parsedEmpty = schema.safeParse({});
    if (parsedEmpty.success) return parsedEmpty.data as unknown as T;
  }

  return undefined as unknown as T;
}

function parseStored<T>(raw: string | null, schema: z.ZodType<T>, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  try {
    const json = JSON.parse(raw);
    const parsed = schema.safeParse(json);
    if (parsed.success) return parsed.data;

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

  if (isObjectSchema && isPlainObject(update) && isPlainObject(prev)) {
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

function useListener(key: string | undefined, onChange: () => void): void {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!key) return;
    onChangeRef.current();

    const unsubscribe = subscribeKey(key, () => onChangeRef.current());
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) onChangeRef.current();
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
  }, [key]);
}

export function createLocalStorage<Schema extends z.ZodType>(
  key: string,
  inputSchema: Schema,
  options?: CreateLocalStorageOptions<z.infer<Schema>>,
) {
  type T = z.infer<Schema>;
  const schema = inputSchema as unknown as z.ZodType<T>;

  const isObjectSchema = schema instanceof z.ZodObject;
  const defaultValue: T = computeDefault(schema, options?.default);

  return function useStore() {
    const [state, setState] = useState<T>(() => parseStored(readRaw(key), schema, defaultValue));

    useListener(key, () => {
      setState(parseStored(readRaw(key), schema, defaultValue));
    });

    const set = useCallback(function set(update: LocalStorageUpdate<T>) {
      setState((prev) => {
        const resolved = resolveNextValue(prev, update, isObjectSchema);
        const parsed = schema.safeParse(resolved);
        const nextValue = parsed.success ? (parsed.data as T) : resolved;
        writeRaw(key, nextValue);
        return nextValue;
      });
    }, []);

    const reset = useCallback(function reset() {
      writeRaw(key, defaultValue);
      setState(defaultValue);
    }, []);

    const remove = useCallback(function remove() {
      removeRaw(key);
      setState(defaultValue);
    }, []);

    const setter = useMemo(function buildSetter() {
      const s = set as LocalStorageSetter<T>;
      s.reset = reset;
      s.remove = remove;
      return s;
    }, [set, reset, remove]);

    return [state, setter] as const;
  };
}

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

  useListener(key, () => {
    try {
      const stored = window.localStorage.getItem(key);
      setValue(stored === null ? defaultValue : (JSON.parse(stored) as T));
    } catch {
      setValue(defaultValue);
    }
  });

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
