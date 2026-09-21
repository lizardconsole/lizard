"use client";

import { CalendarRangePicker, type CalendarRangePickerProps } from "@/components/calendar-range-picker";

export type RangePickerProps = Omit<CalendarRangePickerProps, "includeTime">;

export function DateRangePicker(props: RangePickerProps) {
  return <CalendarRangePicker {...props} includeTime={false} />;
}

export function DatetimeRangePicker(props: RangePickerProps) {
  return <CalendarRangePicker {...props} includeTime />;
}
