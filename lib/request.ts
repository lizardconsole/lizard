"use client";

// Query params a caller wants appended to the URL — every value stringified,
// `undefined`/`null` dropped instead of turning into the literal string
// "undefined" (the shape an optional filter like `q`/`schema` naturally
// takes), so callers stop hand-building `?a=${encodeURIComponent(a)}&b=...`
// strings themselves.
// An array becomes one repeated key (?tags=a&tags=b), which is what
// searchParams.getAll() reads on the server.
export type RequestParamValue = string | number | boolean | undefined | null;
export type RequestParams = Record<string, RequestParamValue | RequestParamValue[]>;

export interface RequestOptions extends RequestInit {
  params?: RequestParams;
}

// Exported standalone for the rare caller that needs the raw Response (e.g.
// to read a header like X-Total-Count) rather than request()'s parsed-body-
// or-throw shape.
export function withParams(url: string, params: RequestParams | undefined): string {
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
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  export function patch<T = unknown>(url: string, body?: unknown, init?: Omit<RequestOptions, "method" | "body">) {
    return request<T>(url, {
      ...init,
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...init?.headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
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
