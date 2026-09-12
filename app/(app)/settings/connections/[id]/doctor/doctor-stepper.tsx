"use client";

import { defineStepper } from "@stepperize/react";
import { Check, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

export const doctorStepper = defineStepper([
  { id: "schema", title: "Read schema", description: "Introspect every table in the connection." },
  { id: "labels", title: "Name tables", description: "Propose a human label and grouping tags per table." },
  { id: "relationships", title: "Find relationships", description: "Spot joins the schema implies but never declared." },
  { id: "review", title: "Review and apply", description: "Nothing is written until you apply it." },
]);

export type DoctorStepId = (typeof doctorStepper.steps)[number]["id"];

export interface DoctorStepperProps {
  step: DoctorStepId;
  completed: DoctorStepId[];
  failed?: DoctorStepId | null;
  progress: Partial<Record<DoctorStepId, { done: number; total: number }>>;
}

function Indicator({
  state,
  index,
}: {
  state: "done" | "active" | "error" | "upcoming";
  index: number;
}) {
  if (state === "done") return <Check className="size-3.5" />;
  if (state === "error") return <TriangleAlert className="size-3.5" />;
  if (state === "active") return <Loader2 className="size-3.5 animate-spin" />;
  return <span className="text-[11px]">{index + 1}</span>;
}

export function DoctorStepper({ step, completed, failed, progress }: DoctorStepperProps) {
  return (
    <doctorStepper.Stepper.Root step={step} completed={completed} orientation="vertical" linear>
      <doctorStepper.Stepper.List className="flex flex-col">
        <doctorStepper.Stepper.Items>
          {(s, index) => {
            const isDone = completed.includes(s.id);
            const isError = failed === s.id;
            const isActive = step === s.id && !isDone && !isError;
            const state = isError ? "error" : isDone ? "done" : isActive ? "active" : "upcoming";
            const bar = progress[s.id];
            const pct = bar && bar.total > 0 ? Math.round((bar.done / bar.total) * 100) : 0;
            return (
              <doctorStepper.Stepper.Item key={s.id} step={s.id} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <doctorStepper.Stepper.Indicator
                    className={cn(
                      "grid place-items-center size-6 rounded-full shrink-0",
                      state === "done" && "bg-primary text-primary-foreground",
                      state === "active" && "bg-primary/15 text-primary",
                      state === "error" && "bg-destructive/15 text-destructive",
                      state === "upcoming" && "border",
                    )}
                    style={
                      state === "upcoming"
                        ? { borderColor: "var(--border)", color: "var(--muted-foreground-faint)" }
                        : undefined
                    }
                  >
                    <Indicator state={state} index={index} />
                  </doctorStepper.Stepper.Indicator>
                  {index < doctorStepper.steps.length - 1 && (
                    <span
                      className="w-px flex-1 my-1"
                      style={{ background: isDone ? "var(--primary)" : "var(--border)" }}
                    />
                  )}
                </div>
                <div className={cn("min-w-0 flex-1", index < doctorStepper.steps.length - 1 && "pb-4")}>
                  <doctorStepper.Stepper.Title
                    className={cn("text-[13.5px] leading-6", state === "upcoming" && "opacity-60")}
                    style={{ fontWeight: state === "active" ? 600 : 500 }}
                  >
                    {s.title}
                    {bar && bar.total > 0 && state !== "upcoming" && (
                      <span className="ml-2 font-normal text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
                        {bar.done}/{bar.total} batches
                      </span>
                    )}
                  </doctorStepper.Stepper.Title>
                  <doctorStepper.Stepper.Description
                    className={cn("text-[12.5px]", state === "upcoming" && "opacity-60")}
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    {s.description}
                  </doctorStepper.Stepper.Description>
                  {state === "active" && bar && bar.total > 0 && (
                    <div className="mt-2 h-1 max-w-xs rounded-full overflow-hidden" style={{ background: "var(--muted)" }}>
                      <div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
              </doctorStepper.Stepper.Item>
            );
          }}
        </doctorStepper.Stepper.Items>
      </doctorStepper.Stepper.List>
    </doctorStepper.Stepper.Root>
  );
}
