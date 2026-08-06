"use client";

// Publishes the browser's timezone to the server as a cookie.
//
// A cookie rather than a header so it needs no call-site changes: it rides
// every same-origin request automatically, where a header would mean wrapping
// every fetch in the app. The server reads it in lib/timezone.ts and sets the
// database session's zone from it, so timestamps come back already rendered
// in it — nothing on the client ever converts a date.
//
// Re-asserted on mount rather than written once: a laptop that travels, or a
// machine whose zone is corrected, should take effect on the next load rather
// than persisting a stale zone for a year.
import { useEffect } from "react";
import { TIMEZONE_COOKIE, TIMEZONE_COOKIE_MAX_AGE_S } from "@/config";

export function TimezoneCookie() {
  useEffect(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (!tz) return;
      // Not httpOnly by necessity — the client is the one writing it. It holds
      // a zone name and nothing else. SameSite=Lax so it still rides normal
      // navigations without being sent cross-site.
      document.cookie = `${TIMEZONE_COOKIE}=${encodeURIComponent(tz)}; path=/; max-age=${TIMEZONE_COOKIE_MAX_AGE_S}; samesite=lax`;
    } catch {
      /* no Intl or no document — the server falls back to UTC on its own */
    }
  }, []);

  return null;
}
