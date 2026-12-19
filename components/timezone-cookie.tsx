"use client";

import { useEffect } from "react";
import { config } from "@/config/client";

export function TimezoneCookie() {
  useEffect(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (!tz) return;
      document.cookie = `${config.TIMEZONE_COOKIE}=${encodeURIComponent(tz)}; path=/; max-age=${config.TIMEZONE_COOKIE_MAX_AGE_SECONDS}; samesite=lax`;
    } catch {}
  }, []);

  return null;
}
