import type { ChildrenProps } from "@/lib/types";
import type { Metadata, Viewport } from "next";
import NextTopLoader from "nextjs-toploader";
import { SerwistProvider } from "@serwist/turbopack/react";

import "./globals.css";
import { Providers } from "./providers";
import { UnregisterServiceWorkers } from "./unregister-service-workers";
import { TimezoneCookie } from "@/components/timezone-cookie";
import { Toaster } from "@/components/ui/sonner";
import localFont from "next/font/local";
import { cn } from "@/lib/utils";
import { THEME_COLOR } from "../lib/theme-color";
import { APP_NAME } from "@/lib/brand";

const geist = localFont({
  src: "./fonts/GeistLatin.woff2",
  variable: "--font-sans",
  display: "swap",
});

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLOR.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLOR.dark },
  ],
};

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "AI-native data console for your Postgres, MySQL, and MongoDB fleet",
};

export default function RootLayout({ children }: ChildrenProps) {
  return (
    <html lang="en" suppressHydrationWarning className={cn("font-sans", geist.variable)}>
      <body className="antialiased" suppressHydrationWarning>
        <NextTopLoader color="var(--color-primary)" />
        {process.env.NODE_ENV === "development" && <UnregisterServiceWorkers />}
        <SerwistProvider swUrl="/sw.js" disable={process.env.NODE_ENV === "development"}>
          <TimezoneCookie />
          <Providers>{children}</Providers>
        </SerwistProvider>
        <Toaster />
      </body>
    </html>
  );
}
