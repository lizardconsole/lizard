"use client";

import { CalendarRangePicker, type CalendarRangePickerProps } from "@/components/daterange-picker";

export type DateRangePickerProps = Omit<CalendarRangePickerProps, "includeTime">;

export function DateRangePicker(props: DateRangePickerProps) {
  return <CalendarRangePicker {...props} includeTime={false} />;
}
