"use client";

import { APP_SLUG } from "@/lib/brand";
import { JSONCode } from "@/components/browse/json-code";
import { CopyButton } from "@/components/copy-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CopyField } from "./copy-field";

interface ConnectExamplesProps {
  appKey: string;
}

function mcpConfig(origin: string, authorization: string): string {
  const server = { type: "http", url: `${origin}/api/mcp`, headers: { Authorization: authorization } };
  return JSON.stringify({ mcpServers: { [APP_SLUG]: server } }, null, 2);
}

export function ConnectExamples({ appKey }: ConnectExamplesProps) {
  const { origin } = window.location;
  const authorization = `Basic ${appKey}`;
  const config = mcpConfig(origin, authorization);

  return (
    <Tabs defaultValue="mcp">
      <TabsList>
        <TabsTrigger value="mcp">MCP</TabsTrigger>
        <TabsTrigger value="api">API</TabsTrigger>
      </TabsList>
      <TabsContent value="mcp">
        <div className="relative overflow-hidden rounded-md border text-xs">
          <JSONCode value={config} />
          <div className="absolute top-2 right-2 z-10">
            <CopyButton text={config} />
          </div>
        </div>
      </TabsContent>
      <TabsContent value="api">
        <CopyField label="Command" value={`curl -H "Authorization: ${authorization}" ${origin}/api/connections`} />
      </TabsContent>
    </Tabs>
  );
}
