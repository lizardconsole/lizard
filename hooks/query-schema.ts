"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { z } from "zod";
import { toast } from "sonner";
import { produceWithPatches, type Draft } from "@/hooks/immer";
import { rawParamsFrom, safeParseObject, type Infer, type TolerantParseResult } from "@/lib/zod";
import { stringify, type QueryParams } from "@/lib/query-string";
import { isEqual } from "@/lib/is-equal";
import { rawEquals } from "@/lib/query-param-encoders";
import { signature } from "@/lib/utils";

type PendingState = Record<string, string[] | null>;

function defaultFor(field: z.core.$ZodType): unknown {
  const result = (field as z.ZodType).safeParse(undefined);
  return result.success ? result.data : undefined;
}

function encodeValue(field: z.core.$ZodType, value: unknown): string[] | null {
  if (value === null || value === undefined) return null;
  if (isEqual(value, defaultFor(field))) return null;
  if (Array.isArray(value)) return value.length > 0 ? value.map(String) : null;
  if (typeof value === "object") return [JSON.stringify(value)];
  return [String(value)];
}

export interface UseQuerySchemaOptions {
  debounce?: number;
}

export type QueryPatch<Shape extends z.ZodRawShape> = Partial<{ [K in keyof Shape]: z.output<Shape[K]> | null }>;

export type QueryRecipe<Shape extends z.ZodRawShape> = (draft: Draft<Infer<Shape>>) => void;

export function createQuerySchema<Shape extends z.ZodRawShape>(shape: Shape) {
  const keys = Object.keys(shape);
  const schema = z.object(shape);
  const defaults = Object.fromEntries(
    keys.flatMap((key) => {
      const field = shape[key];
      return field ? [[key, defaultFor(field)] as const] : [];
    }),
  ) as z.output<typeof schema>;

  return function useQuerySchema({ debounce: debounceMs = 0 }: UseQuerySchemaOptions = {}): [
    Infer<Shape>,
    (update: QueryPatch<Shape> | QueryRecipe<Shape>) => void,
    boolean,
  ] {
    const router = useRouter();
    const searchParams = useSearchParams();
    const [pending, setPending] = useState<PendingState>({});
    const [isPending, startTransition] = useTransition();
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const resolvedRaw = keys.map((key) => (key in pending ? (pending[key] ?? []) : searchParams.getAll(key)));
    const sig = signature(resolvedRaw, keys);

    const { values, error } = useMemo((): TolerantParseResult<Shape> => {
      const params = new URLSearchParams();
      keys.forEach((key, i) => {
        for (const v of resolvedRaw[i] ?? []) params.append(key, v);
      });
      return safeParseObject(schema, rawParamsFrom(shape, params), defaults);
    }, [sig]);

    useEffect(() => {
      if (error) toast.error(`Invalid link: ${error}`);
    }, [error]);

    useEffect(() => {
      setPending((p) => {
        const next: PendingState = {};
        let settled = false;
        for (const [key, value] of Object.entries(p)) {
          if (rawEquals(value, searchParams.getAll(key))) settled = true;
          else next[key] = value;
        }
        return settled ? next : p;
      });
    }, [searchParams]);

    useEffect(() => {
      return () => {
        if (timer.current) clearTimeout(timer.current);
      };
    }, []);

    function patchFrom(recipe: QueryRecipe<Shape>): QueryPatch<Shape> {
      const [next, patches] = produceWithPatches(values, recipe);
      const result: Record<string, unknown> = {};
      for (const p of patches) {
        const touched = p.path.length === 0 ? keys : [String(p.path[0])];
        for (const key of touched) {
          if (key in shape) result[key] = (next as Record<string, unknown>)[key];
        }
      }
      return result as QueryPatch<Shape>;
    }

    function set(update: QueryPatch<Shape> | QueryRecipe<Shape>) {
      const patch = typeof update === "function" ? patchFrom(update) : update;
      const pendingPatch: PendingState = {};
      const encoded: QueryParams = {};
      for (const [key, value] of Object.entries(patch)) {
        const field = shape[key];
        if (!field) continue;
        const raw = encodeValue(field, value);
        pendingPatch[key] = raw;
        encoded[key] = raw;
      }
      setPending((p) => ({ ...p, ...pendingPatch }));
      if (timer.current) clearTimeout(timer.current);

      function write() {
        const search = typeof window !== "undefined" ? window.location.search : searchParams.toString();
        const qs = stringify(encoded, search);
        const currentQs = search.startsWith("?") ? search.slice(1) : search;
        if (qs === currentQs) return;
        startTransition(() => {
          router.replace(qs ? `?${qs}` : window.location.pathname, { scroll: false });
        });
      }

      if (debounceMs <= 0) write();
      else timer.current = setTimeout(write, debounceMs);
    }

    return [values, set, isPending];
  };
}

export const createQueryParamSchema = createQuerySchema;
