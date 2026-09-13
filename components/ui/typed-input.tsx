"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";

export function TypedInput({
  type = "text",
  value,
  onChange,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "type"> & {
  type?: React.ComponentProps<typeof Input>["type"];
  value: string | number;
  onChange: (value: string | number) => void;
}) {
  return (
    <Input
      type={type}
      value={value}
      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
        if (type === "number") {
          onChange(Number.isNaN(e.target.valueAsNumber) ? "" : e.target.valueAsNumber);
        } else {
          onChange(e.target.value);
        }
      }}
      {...props}
    />
  );
}
