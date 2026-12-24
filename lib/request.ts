"use client";

import { Channel } from "@/lib/channel";

interface SseInit {
  params?: RequestParams;
  signal?: AbortSignal;
}

const GATEWAY_STATUSES = new Set([502, 504]);

const UNAUTHORIZED = 401;

const LOGIN_PATH = "/login";

let reauthenticating = false;

function redirectOnUnauthorized(status: number): void {
  if (status !== UNAUTHORIZED || reauthenticating) return;
  if (window.location.pathname === LOGIN_PATH) return;
  reauthenticating = true;
  const here = `${window.location.pathname}${window.location.search}`;
  window.location.assign(`${LOGIN_PATH}?redirect=${encodeURIComponent(here)}`);
}

async function send(url: string, init: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  redirectOnUnauthorized(res.status);
  return res;
}

export class ConnectionLostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConnectionLostError";
  }
}

export type RequestParamValue = string | number | boolean | undefined | null;
export type RequestParams = Record<string, RequestParamValue | RequestParamValue[]>;

export interface RequestOptions extends RequestInit {
  params?: RequestParams;
}

interface UploadFailure {
  error: unknown;
}

interface UploadState<T> {
  queue: request.ProgressUpdate<T>[];
  latest: request.ProgressUpdate<T> | null;
  failure: UploadFailure | null;
  finished: boolean;
  wake: (() => void) | null;
}

interface ErrorBody {
  error?: string;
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
  const res = await send(withParams(url, params), rest);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Request failed");
  return body;
}

export namespace request {
  export async function text(url: string, init?: RequestOptions): Promise<string> {
    const { params, ...rest } = init ?? {};
    const res = await send(withParams(url, params), rest);
    if (res.ok) return res.text();
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? "Request failed");
  }
  export async function nullable<T = unknown>(url: string, init?: RequestOptions): Promise<T | null> {
    const { params, ...rest } = init ?? {};
    const res = await send(withParams(url, params), rest);
    if (res.status === 404) return null;
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? "Request failed");
    return body;
  }
  export async function page<T = unknown>(url: string, init?: RequestOptions): Promise<PageResult<T>> {
    const { params, ...rest } = init ?? {};
    const res = await send(withParams(url, params), rest);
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

  export type ProgressUpdate<T> = { type: "upload"; loaded: number; total: number } | { type: "uploaded" } | { type: "done"; body: T };

  export namespace post {
    function isRawBody(body: unknown): body is XMLHttpRequestBodyInit {
      return body instanceof Blob || body instanceof FormData || body instanceof ArrayBuffer || ArrayBuffer.isView(body);
    }

    export async function* progress<T = unknown>(
      url: string,
      body?: unknown,
      init?: Omit<RequestOptions, "method" | "body">,
    ): AsyncGenerator<ProgressUpdate<T>> {
      const { params, signal, headers } = init ?? {};
      if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");

      const xhr = new XMLHttpRequest();
      const state: UploadState<T> = { queue: [], latest: null, failure: null, finished: false, wake: null };
      const notify = () => {
        const resume = state.wake;
        state.wake = null;
        resume?.();
      };
      const fail = (error: unknown) => {
        state.failure = { error };
        state.finished = true;
        notify();
      };

      xhr.open("POST", withParams(url, params));
      const raw = isRawBody(body);
      const requestHeaders = new Headers(headers);
      if (!requestHeaders.has("Content-Type") && !(body instanceof FormData)) {
        requestHeaders.set("Content-Type", raw ? "application/octet-stream" : "application/json");
      }
      requestHeaders.forEach((value, key) => xhr.setRequestHeader(key, value));

      xhr.upload.onprogress = (e) => {
        state.latest = { type: "upload", loaded: e.loaded, total: e.lengthComputable ? e.total : 0 };
        notify();
      };
      xhr.upload.onload = () => {
        if (state.latest) state.queue.push(state.latest);
        state.latest = null;
        state.queue.push({ type: "uploaded" });
        notify();
      };
      xhr.onload = () => {
        redirectOnUnauthorized(xhr.status);
        let response: unknown;
        try {
          response = JSON.parse(xhr.responseText);
        } catch {
          const message = `Request failed (HTTP ${xhr.status})`;
          fail(GATEWAY_STATUSES.has(xhr.status) ? new ConnectionLostError(message) : new Error(message));
          return;
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          fail(new Error((response as ErrorBody | null)?.error ?? "Request failed"));
          return;
        }
        state.queue.push({ type: "done", body: response as T });
        state.finished = true;
        notify();
      };
      xhr.onerror = () => fail(new ConnectionLostError("Request failed — the connection was lost"));
      xhr.onabort = () => fail(new DOMException("Request cancelled", "AbortError"));

      const onAbort = () => xhr.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      xhr.send(body === undefined ? null : raw ? body : JSON.stringify(body));

      try {
        for (;;) {
          const queued = state.queue.shift();
          if (queued) {
            yield queued;
            continue;
          }
          if (state.latest) {
            const latest = state.latest;
            state.latest = null;
            yield latest;
            continue;
          }
          if (state.failure) throw state.failure.error;
          if (state.finished) return;
          await new Promise<void>((resolve) => {
            state.wake = resolve;
          });
        }
      } finally {
        signal?.removeEventListener("abort", onAbort);
        if (!state.finished) xhr.abort();
      }
    }
  }

  export function patch<T = unknown>(url: string, body?: unknown, init?: Omit<RequestOptions, "method" | "body">) {
    return request<T>(url, {
      ...init,
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...init?.headers },
      body: body === undefined ? null : JSON.stringify(body),
    });
  }

  export function put<T = unknown>(url: string, body?: unknown, init?: Omit<RequestOptions, "method" | "body">) {
    return request<T>(url, {
      ...init,
      method: "PUT",
      headers: { "Content-Type": "application/json", ...init?.headers },
      body: body === undefined ? null : JSON.stringify(body),
    });
  }

  export async function* sse<T>(url: string, init?: SseInit): AsyncGenerator<T> {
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
    const res = await send(withParams(url, params), { method: "GET", ...rest });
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

  export namespace cache {
    const CACHE_URL = "/api/cache";

    interface CachedValue<T> {
      value: T | null;
    }

    export async function get<T>(key: string, init?: Omit<RequestOptions, "method" | "body" | "params">): Promise<T | null> {
      const { value } = await request<CachedValue<T>>(CACHE_URL, { ...init, params: { key } });
      return value;
    }

    export async function put(key: string, value: unknown, init?: Omit<RequestOptions, "method" | "body" | "params">): Promise<void> {
      await request(CACHE_URL, {
        ...init,
        method: "PUT",
        params: { key },
        headers: { "Content-Type": "application/json", ...init?.headers },
        body: JSON.stringify({ value }),
      });
    }

    export async function remove(key: string, init?: Omit<RequestOptions, "method" | "body" | "params">): Promise<void> {
      await request(CACHE_URL, { ...init, method: "DELETE", params: { key } });
    }
  }
}
