"use client";

import { defineStepper } from "@stepperize/react";
import { Check, Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const doctorStepper = defineStepper([
  { id: "schema", title: "Read schema", description: "Introspect every table." },
  { id: "labels", title: "Name tables", description: "A human label and tags per table." },
  { id: "relationships", title: "Find relationships", description: "Joins the schema never declared." },
]);

export type DoctorStepId = (typeof doctorStepper.steps)[number]["id"];

type StepState = "done" | "running" | "current" | "error" | "upcoming";

export interface DoctorStepperProps {
  step: DoctorStepId;
  completed: DoctorStepId[];
  running?: DoctorStepId[];
  failed?: DoctorStepId | null;
  progress: Partial<Record<DoctorStepId, { done: number; total: number }>>;
  meta?: Partial<Record<DoctorStepId, string>>;
  clickable?: DoctorStepId[];
  onStepClick?: (id: DoctorStepId) => void;
}

function Indicator({ state, index }: { state: StepState; index: number }) {
  if (state === "done") return <Check className="size-3.5" />;
  if (state === "error") return <TriangleAlert className="size-3.5" />;
  if (state === "running") return <Loader2 className="size-3.5 animate-spin" />;
  return <span className="text-[11px]">{index + 1}</span>;
}

export function DoctorStepper({
  step,
  completed,
  running = [],
  failed,
  progress,
  meta,
  clickable = [],
  onStepClick,
}: DoctorStepperProps) {
  const lastIndex = doctorStepper.steps.length - 1;
  return (
    <doctorStepper.Stepper.Root step={step} completed={completed} orientation="vertical" linear>
      <doctorStepper.Stepper.List orientation="vertical" className="flex flex-col">
        <doctorStepper.Stepper.Items>
          {(s, index) => {
            const isError = failed === s.id;
            const isRunning = running.includes(s.id) && !isError;
            const isDone = completed.includes(s.id) && !isRunning;
            const isCurrent = step === s.id && !isDone && !isError && !isRunning;
            const state: StepState = isError
              ? "error"
              : isDone
                ? "done"
                : isRunning
                  ? "running"
                  : isCurrent
                    ? "current"
                    : "upcoming";
            const emphasis = state === "running" || state === "current";
            const isClickable = clickable.includes(s.id);
            const bar = progress[s.id];
            const pct = bar && bar.total > 0 ? Math.round((bar.done / bar.total) * 100) : 0;
            return (
              <doctorStepper.Stepper.Item key={s.id} step={s.id} className="flex gap-3">
                <div className="flex flex-col items-center self-stretch">
                  <doctorStepper.Stepper.Indicator
                    className={cn(
                      "grid place-items-center size-6 rounded-full shrink-0",
                      state === "done" && "bg-primary text-primary-foreground",
                      emphasis && "bg-primary/15 text-primary",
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
                  {index < lastIndex && (
                    <span
                      className="w-px flex-1 my-1"
                      style={{ background: isDone ? "var(--primary)" : "var(--border)" }}
                    />
                  )}
                </div>

                <div className={cn("min-w-0 flex-1", index < lastIndex && "pb-5")}>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={!isClickable}
                    onClick={() => onStepClick?.(s.id)}
                    className={cn(
                      "h-auto w-full items-start justify-start gap-0 px-0 py-0 text-left hover:bg-transparent disabled:opacity-100",
                      isClickable && "cursor-pointer",
                    )}
                  >
                    <doctorStepper.Stepper.Title
                      className={cn("text-[13.5px] leading-6", state === "upcoming" && "opacity-60")}
                      style={{ fontWeight: emphasis ? 600 : 500 }}
                      render={(props) => (
                        <span {...props}>
                          {s.title}
                          {bar && bar.total > 0 && state !== "upcoming" && (
                            <span
                              className="ml-1.5 font-normal text-[12px]"
                              style={{ color: "var(--muted-foreground-faint)" }}
                            >
                              {bar.done}/{bar.total}
                            </span>
                          )}
                        </span>
                      )}
                    />
                  </Button>
                  {step === s.id && (
                    <doctorStepper.Stepper.Description
                      className="text-[12.5px] leading-5"
                      style={{ color: "var(--muted-foreground)" }}
                    >
                      {s.description}
                    </doctorStepper.Stepper.Description>
                  )}
                  {meta?.[s.id] && (
                    <p className="text-[12px] mt-0.5 leading-4" style={{ color: "var(--muted-foreground-faint)" }}>
                      {meta[s.id]}
                    </p>
                  )}
                  {state === "running" && bar && bar.total > 0 && (
                    <div className="mt-2 h-1 rounded-full overflow-hidden" style={{ background: "var(--muted)" }}>
                      <div
                        className="h-full bg-primary transition-[width] duration-300"
                        style={{ width: `${pct}%` }}
                      />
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
