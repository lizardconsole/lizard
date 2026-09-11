export function ConnectionsUsedBadge({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  return (
    <span className="tag" title={names.join(", ")}>
      {names.length} connection{names.length === 1 ? "" : "s"}
    </span>
  );
}
