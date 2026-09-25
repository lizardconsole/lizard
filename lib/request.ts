"use client";

import { Channel } from "@/lib/channel";

export type RequestParamValue = string | number | boolean | undefined | null;
export type RequestParams = Record<string, RequestParamValue | RequestParamValue[]>;

export interface RequestOptions extends RequestInit {
  params?: RequestParams;
}

function withParams(url: string, params: RequestParams | undefined): string {
  if (!params) return url;
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    for (const v of Array.isArray(value) ? value : [value]) {
      if (v === undefined || v === null) continue;
      qs.append(key, String(v));
    }
  }
  const query = qs.toString();
  if (!query) return url;
  return `${url}${url.includes("?") ? "&" : "?"}${query}`;
}

export interface PageResult<T> {
  rows: T[];
  total: number;
}

export async function request<T = unknown>(url: string, init?: RequestOptions): Promise<T> {
  const { params, ...rest } = init ?? {};
  const res = await fetch(withParams(url, params), rest);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Request failed");
  return body;
}

export namespace request {
  export async function page<T = unknown>(url: string, init?: RequestOptions): Promise<PageResult<T>> {
    const { params, ...rest } = init ?? {};
    const res = await fetch(withParams(url, params), rest);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "Request failed");
    const total = Number(res.headers.get("X-Total-Count")) || (Array.isArray(body) ? body.length : 0);
    return { rows: body, total };
  }
  export function post<T = unknown>(url: string, body?: unknown, init?: Omit<RequestOptions, "method" | "body">) {
    return request<T>(url, {
      ...init,
      method: "POST",
      headers: { "Content-Type": "application/json", ...init?.headers },
      body: body === undefined ? null : JSON.stringify(body),
    });
  }

  export function patch<T = unknown>(url: string, body?: unknown, init?: Omit<RequestOptions, "method" | "body">) {
    return request<T>(url, {
      ...init,
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...init?.headers },
      body: body === undefined ? null : JSON.stringify(body),
    });
  }

  export async function* sse<T>(
    url: string,
    init?: { params?: RequestParams; signal?: AbortSignal },
  ): AsyncGenerator<T> {
    const { params, signal } = init ?? {};
    const es = new EventSource(withParams(url, params));
    const channel = new Channel<T>();
    es.onmessage = (ev) => {
      try {
        channel.push(JSON.parse(ev.data) as T);
      } catch {}
    };
    const onAbort = () => channel.end();
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort);
    }
    try {
      yield* channel;
    } finally {
      if (signal) signal.removeEventListener("abort", onAbort);
      es.close();
    }
  }

  async function* fetchSse<T>(url: string, init?: RequestOptions): AsyncGenerator<T> {
    const { params, ...rest } = init ?? {};
    const res = await fetch(withParams(url, params), { method: "GET", ...rest });
    if (!res.ok || !res.body) {
      const failed = await res.json().catch(() => ({}));
      throw new Error(failed.error ?? "Request failed");
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep: number;
      while ((sep = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const line = frame.split("\n").find((l) => l.startsWith("data: "));
        if (line) yield JSON.parse(line.slice(6)) as T;
      }
    }
  }

  export namespace sse {
    export function post<T>(url: string, body?: unknown, init?: Omit<RequestOptions, "method" | "body">) {
      return fetchSse<T>(url, {
        ...init,
        method: "POST",
        headers: { "Content-Type": "application/json", ...init?.headers },
        body: body === undefined ? null : JSON.stringify(body),
      });
    }
  }

  export function del<T = unknown>(url: string, body?: unknown, init?: Omit<RequestOptions, "method">) {
    if (body) {
      return request<T>(url, {
        ...init,
        method: "DELETE",
        headers: { "Content-Type": "application/json", ...init?.headers },
        body: JSON.stringify(body),
      });
    }
    return request<T>(url, { ...init, method: "DELETE" });
  }
}
