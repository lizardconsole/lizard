"use client";

import { useEffect, useRef } from "react";

interface ShadowDomProps {
  html: string;
  className?: string;
}

export function ShadowDom({ html, className }: ShadowDomProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const shadowRef = useRef<ShadowRoot | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (!shadowRef.current) shadowRef.current = host.attachShadow({ mode: "open" });
    shadowRef.current.innerHTML = html;
  }, [html]);

  return <div ref={hostRef} className={className} />;
}
