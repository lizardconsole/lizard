import type { Metadata, Viewport } from "next";
import NextTopLoader from "nextjs-toploader";
import { SerwistProvider } from "@serwist/turbopack/react";

import "./globals.css";
import { Providers } from "./providers";
import { TimezoneCookie } from "@/components/timezone-cookie";
import { Toaster } from "@/components/ui/sonner";
import { Geist } from "next/font/google";
import { cn } from "@/lib/utils";
import { THEME_COLOR } from "../lib/theme-color";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLOR.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLOR.dark },
  ],
};

export const metadata: Metadata = {
  title: "Lizard",
  description: "AI-native data console for your Postgres, MySQL, and MongoDB fleet",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={cn("font-sans", geist.variable)}>
      <body className="antialiased">
        <NextTopLoader color="var(--color-primary)" />
        <SerwistProvider swUrl="/sw.js" disable={process.env.NODE_ENV === "development"}>
          <TimezoneCookie />
          <Providers>{children}</Providers>
        </SerwistProvider>
        <Toaster />
      </body>
    </html>
  );
}
