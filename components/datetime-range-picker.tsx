"use client";

import { CalendarRangePicker, type CalendarRangePickerProps } from "@/components/daterange-picker";

export type DatetimeRangePickerProps = Omit<CalendarRangePickerProps, "includeTime">;

export function DatetimeRangePicker(props: DatetimeRangePickerProps) {
  return <CalendarRangePicker {...props} includeTime />;
}
