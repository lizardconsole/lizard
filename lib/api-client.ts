"use client";

export async function request<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Request failed");
  return body;
}

export namespace request {
  export function post<T = unknown>(url: string, body?: unknown, init?: Omit<RequestInit, "method" | "body">) {
    return request<T>(url, {
      ...init,
      method: "POST",
      headers: { "Content-Type": "application/json", ...init?.headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  export function patch<T = unknown>(url: string, body?: unknown, init?: Omit<RequestInit, "method" | "body">) {
    return request<T>(url, {
      ...init,
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...init?.headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  export function del<T = unknown>(url: string, body?: unknown, init?: Omit<RequestInit, "method">) {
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
