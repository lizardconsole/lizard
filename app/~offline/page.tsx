"use client";

import { WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { APP_NAME } from "@/lib/brand";

export default function OfflinePage() {
  return (
    <div className="h-screen flex flex-col items-center justify-center gap-3 text-center px-6">
      <WifiOff className="size-8" style={{ color: "var(--muted-foreground-faint)" }} />
      <div>
        <h1 className="text-base font-semibold">You&apos;re offline</h1>
        <p className="text-[13px] mt-1" style={{ color: "var(--muted-foreground)" }}>
          {APP_NAME} needs a connection to your databases — this page will load once you&apos;re back online.
        </p>
      </div>
      <Button size="sm" onClick={() => location.reload()}>
        Retry
      </Button>
    </div>
  );
}
