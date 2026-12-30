"use client";

import { useEffect, useState } from "react";
import { setBsCalendarRows, type BsCalendarYearRow } from "@/lib/bs-calendar";

/**
 * Loads the server's BS calendar rows into the browser cache so BS date hints
 * match Settings -> BS Calendar, including added or edited years.
 */
export function BsCalendarClientSync({ rows }: { rows: BsCalendarYearRow[] }) {
  const key = JSON.stringify(rows);
  // Apply before the first client render so hints use the same calendar as the server.
  useState(() => {
    setBsCalendarRows(rows);
    return true;
  });
  // Keep the browser cache current after Settings -> BS Calendar edits.
  useEffect(() => {
    setBsCalendarRows(rows);
  }, [rows, key]);
  return null;
}
