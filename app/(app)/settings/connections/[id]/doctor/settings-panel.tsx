"use client";

export interface SettingsPanelProps {
  title: string;
  description: string;
  action: React.ReactNode;
  children: React.ReactNode;
}

export function SettingsPanel({ title, description, action, children }: SettingsPanelProps) {
  return (
    <section className="rounded-lg border p-3.5 flex flex-col gap-3.5" style={{ borderColor: "var(--border)" }}>
      <div className="min-w-0">
        <h3 className="text-[13.5px] font-semibold">{title}</h3>
        <p className="text-[12px] mt-0.5 leading-4" style={{ color: "var(--muted-foreground)" }}>
          {description}
        </p>
      </div>

      {children}

      {action && (
        <div className="flex justify-end items-center pt-2 border-t border-border/60">
          {action}
        </div>
      )}
    </section>
  );
}
