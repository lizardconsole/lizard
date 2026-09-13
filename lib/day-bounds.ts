const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function splitDateAndTime(value: string): [string, string] {
  const [date = "", time = ""] = value.trim().split(/[T ]/);
  return [date, time.slice(0, 5)];
}

export function joinDateAndTime(date: string, time: string): string {
  if (!date) return "";
  return time ? `${date} ${time}` : date;
}

export function isDateOnly(value: unknown): boolean {
  return typeof value === "string" && DATE_ONLY.test(value.trim());
}

export function nextDay(date: string): string {
  const d = new Date(`${date.trim()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function dayStart(date: string): string {
  return `${date.trim()} 00:00:00`;
}

export function dayEnd(date: string): string {
  return `${date.trim()} 23:59:59`;
}
