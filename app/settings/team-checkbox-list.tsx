"use client";

// A small closed set (the caller's own teams, or — for an admin — every
// team) rendered as plain checkboxes, not a search combobox: team counts run
// to dozens, not the thousands that make connections/users need server-side
// search. Shared by the dashboard save dialog, the dashboard settings page,
// and new-user creation — all three used to carry a near-identical copy of
// this block.
export interface TeamOption {
  id: string;
  name: string;
}

export function TeamCheckboxList({
  teams,
  selected,
  onChange,
  label = "Teams",
}: {
  teams: TeamOption[];
  selected: string[];
  onChange: (ids: string[]) => void;
  label?: string;
}) {
  if (teams.length === 0) return null;
  return (
    <div>
      <label className="label">{label}</label>
      <div className="space-y-1">
        {teams.map((t) => (
          <label key={t.id} className="flex items-center gap-2 text-[13px] cursor-pointer">
            <input
              type="checkbox"
              checked={selected.includes(t.id)}
              onChange={(e) =>
                onChange(e.target.checked ? [...selected, t.id] : selected.filter((id) => id !== t.id))
              }
            />
            {t.name}
          </label>
        ))}
      </div>
    </div>
  );
}
