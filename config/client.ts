"use client";

import type { ReactNode } from "react";
import type { ClientConfig } from "./read-client";

export const config: ClientConfig = {} as ClientConfig;

export function ClientConfigProvider({ value, children }: { value: ClientConfig; children: ReactNode }) {
  Object.assign(config, value);
  return children;
}
