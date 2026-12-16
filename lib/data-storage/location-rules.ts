import type { StorageProvider } from "@/lib/types";

export function isAccountLocation(location: string): boolean {
  return location.endsWith("://");
}

export function canTestLocation(provider: StorageProvider, location: string): boolean {
  return provider === "local" || !isAccountLocation(location);
}

export function trimLeadingSlashes(path: string): string {
  let start = 0;
  while (path[start] === "/") start++;
  return path.slice(start);
}

export function storageUrlLabel(host: string): string {
  const schemeEnd = host.indexOf("://");
  if (schemeEnd === -1) return host;
  const storageEnd = host.indexOf("/", schemeEnd + 3);
  if (storageEnd === -1) return host;
  return `${host.slice(0, storageEnd)}/${trimLeadingSlashes(host.slice(storageEnd))}`;
}

export function joinLocation(location: string, path: string): string {
  const base = location.endsWith("/") ? location.slice(0, -1) : location;
  return `${base}/${trimLeadingSlashes(path)}`;
}
