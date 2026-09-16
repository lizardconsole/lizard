"use client";

export interface SettingsPanelProps {
  title: string;
  description: string;
  action: React.ReactNode;
  children: React.ReactNode;
}

export function SettingsPanel({ title, description, action, children }: SettingsPanelProps) {
  return (
    <section className="rounded-lg border p-3 flex flex-col gap-3" style={{ borderColor: "var(--border)" }}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <h3 className="text-[13px] font-semibold">{title}</h3>
          <p className="text-[12px] mt-0.5 leading-4" style={{ color: "var(--muted-foreground)" }}>
            {description}
          </p>
        </div>
        <div className="shrink-0">{action}</div>
      </div>
      {children}
    </section>
  );
}
