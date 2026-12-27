"use client";

import type { ReactNode } from "react";
import type { ChildrenProps } from "@/lib/types";
import { useInView } from "@/hooks/in-view";

export interface LazyMountProps extends ChildrenProps {
  placeholder?: ReactNode;
  margin?: string;
  className?: string;
}

export function LazyMount({ children, placeholder = <div className="h-32" />, margin = "100px", className }: LazyMountProps) {
  const [ref, inView] = useInView<HTMLDivElement>({ margin });
  return (
    <div ref={ref} className={className}>
      {inView ? children : placeholder}
    </div>
  );
}
