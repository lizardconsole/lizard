"use client";

import { APP_SLUG } from "@/lib/brand";
import { JSONCode } from "@/components/browse/json-code";
import { CopyButton } from "@/components/copy-button";

interface ConnectExamplesProps {
  appKey: string;
}

function mcpConfig(origin: string, authorization: string): string {
  const server = { type: "http", url: `${origin}/api/mcp`, headers: { Authorization: authorization } };
  return JSON.stringify({ mcpServers: { [APP_SLUG]: server } }, null, 2);
}

export function ConnectExamples({ appKey }: ConnectExamplesProps) {
  const config = mcpConfig(window.location.origin, `Basic ${appKey}`);

  return (
    <div className="relative overflow-hidden rounded-md border text-xs">
      <JSONCode value={config} />
      <div className="absolute top-2 right-2 z-10">
        <CopyButton text={config} />
      </div>
    </div>
  );
}
