import type { Metadata, Viewport } from "next";
import NextTopLoader from "nextjs-toploader";
import { SerwistProvider } from "@serwist/turbopack/react";

import "./globals.css";
import { Providers } from "./providers";
import { TimezoneCookie } from "@/components/timezone-cookie";
import { Toaster } from "@/components/ui/sonner";
import { Geist } from "next/font/google";
import { cn } from "@/lib/utils";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: "Lizard",
  description: "AI-native data console for your Postgres, MySQL, and MongoDB fleet",
};

export const viewport: Viewport = {
  themeColor: "#7c3aed",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={cn("font-sans", geist.variable)}>
      <body className="antialiased">
        <NextTopLoader color="var(--color-primary)" />
        {/* Registers the offline/app-shell service worker (app/sw.ts) — a
            no-op in development so an active SW can't shadow live-reloaded
            code while iterating. */}
        <SerwistProvider swUrl="/sw.js" disable={process.env.NODE_ENV === "development"}>
          <TimezoneCookie />
          {/* Chrome (sidebar, command palette, auth) is not here — it wraps
              only the authenticated group, in app/(app)/layout.tsx. This
              layout stays free of dynamic APIs so /login and /~offline keep
              prerendering as static HTML, which the service worker precaches
              as its offline fallback. */}
          <Providers>{children}</Providers>
        </SerwistProvider>
        <Toaster />
      </body>
    </html>
  );
}
