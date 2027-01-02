"use client";

import * as React from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  BS_MONTHS,
  adToBs,
  bsToAd,
  isValidBsDate,
  nepalToday,
  parseBsParts,
} from "@/lib/dates";
import { getBsCalendarSnapshot } from "@/lib/bs-calendar";
import { cn } from "@/lib/utils";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** One BS date text input (YYYY-MM-DD) with a BS calendar popover. */
export function BsDateInput({
  name,
  value,
  onChange,
  ariaLabel,
  align = "left",
  className,
}: {
  name: string;
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  align?: "left" | "right";
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const todayBs = React.useMemo(() => {
    try {
      return adToBs(nepalToday());
    } catch {
      return "";
    }
  }, []);
  const [view, setView] = React.useState<{ year: number; month: number }>(() => {
    const base = isValidBsDate(value) ? value : todayBs;
    if (base) {
      const p = parseBsParts(base);
      return { year: p.year, month: p.month };
    }
    return { year: 2083, month: 1 };
  });

  const openPicker = () => {
    if (isValidBsDate(value)) {
      const p = parseBsParts(value);
      setView({ year: p.year, month: p.month });
    } else if (todayBs) {
      const p = parseBsParts(todayBs);
      setView({ year: p.year, month: p.month });
    }
    setOpen((was) => !was);
  };

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const snapshot = getBsCalendarSnapshot();
  const yearEntry = snapshot.byYear.get(view.year);
  const daysInMonth = yearEntry?.months[view.month - 1] ?? 30;
  const firstBs = `${view.year}-${pad2(view.month)}-01`;
  let firstWeekday = 0;
  try {
    firstWeekday = bsToAd(firstBs).getUTCDay();
  } catch {
    firstWeekday = 0;
  }
  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const moveMonth = (delta: number) => {
    setView((prev) => {
      let month = prev.month + delta;
      let year = prev.year;
      while (month > 12) {
        month -= 12;
        year += 1;
      }
      while (month < 1) {
        month += 12;
        year -= 1;
      }
      if (!snapshot.byYear.has(year)) return prev;
      return { year, month };
    });
  };

  const selectDay = (day: number) => {
    const next = `${view.year}-${pad2(view.month)}-${pad2(day)}`;
    onChange(next);
    setOpen(false);
  };

  const selectedParts = isValidBsDate(value) ? parseBsParts(value) : null;

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <Input
        name={name}
        value={value}
        onChange={(event) => {
          const next = event.currentTarget.value;
          onChange(next);
          if (isValidBsDate(next)) {
            const p = parseBsParts(next);
            setView({ year: p.year, month: p.month });
          }
        }}
        placeholder="YYYY-MM-DD"
        aria-label={ariaLabel}
        autoComplete="off"
        inputMode="numeric"
        maxLength={10}
        className="h-9 w-full pr-12 text-xs sm:w-[9.75rem]"
      />
      <span className="pointer-events-none absolute right-8 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-muted-foreground">
        BS
      </span>
      <button
        type="button"
        onClick={openPicker}
        aria-label={`Open BS calendar, ${ariaLabel}`}
        aria-expanded={open}
        className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <CalendarDays className="h-4 w-4" />
      </button>

      {open && (
        <div
          className={cn(
            "absolute top-full z-50 mt-1 w-[17.5rem] rounded-lg border bg-card p-3 text-card-foreground shadow-lg",
            align === "right" ? "right-0" : "left-0",
          )}
          role="dialog"
          aria-label="Choose BS date"
        >
          <div className="flex items-center justify-between gap-1">
            <button
              type="button"
              onClick={() => moveMonth(-1)}
              aria-label="Previous BS month"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded border hover:bg-accent"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-1">
              <select
                aria-label="BS month"
                value={view.month}
                onChange={(event) =>
                  setView((prev) => ({ ...prev, month: Number(event.currentTarget.value) }))
                }
                className="h-7 rounded border border-input bg-card px-1 text-xs font-semibold"
              >
                {BS_MONTHS.map((name, index) => (
                  <option key={name} value={index + 1}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                aria-label="BS year"
                value={view.year}
                onChange={(event) =>
                  setView((prev) => ({ ...prev, year: Number(event.currentTarget.value) }))
                }
                className="h-7 rounded border border-input bg-card px-1 font-mono text-xs font-semibold"
              >
                {snapshot.years.map((entry) => (
                  <option key={entry.year} value={entry.year}>
                    {entry.year}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => moveMonth(1)}
              aria-label="Next BS month"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded border hover:bg-accent"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-2 grid grid-cols-7 gap-0.5 text-center text-[10px] font-semibold uppercase text-muted-foreground">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
              <span key={day} className="py-1">
                {day}
              </span>
            ))}
          </div>
          <div className="mt-0.5 grid grid-cols-7 gap-0.5">
            {cells.map((day, index) => {
              if (day === null) {
                return <span key={`blank-${index}`} className="h-8" />;
              }
              const bsDate = `${view.year}-${pad2(view.month)}-${pad2(day)}`;
              const selected =
                selectedParts?.year === view.year &&
                selectedParts.month === view.month &&
                selectedParts.day === day;
              const isToday = todayBs === bsDate;
              const weekday = (firstWeekday + day - 1) % 7;
              return (
                <button
                  key={bsDate}
                  type="button"
                  onClick={() => selectDay(day)}
                  aria-label={bsDate}
                  aria-pressed={selected}
                  className={cn(
                    "flex h-8 cursor-pointer items-center justify-center rounded text-xs transition-colors hover:bg-accent",
                    weekday === 6 && "text-destructive",
                    isToday && !selected && "border border-primary font-semibold",
                    selected && "bg-primary font-semibold text-primary-foreground hover:bg-primary",
                  )}
                >
                  {day}
                </button>
              );
            })}
          </div>

          <div className="mt-2 flex items-center justify-between border-t pt-2 text-xs">
            <button
              type="button"
              onClick={() => {
                if (todayBs) {
                  onChange(todayBs);
                  const p = parseBsParts(todayBs);
                  setView({ year: p.year, month: p.month });
                }
                setOpen(false);
              }}
              className="cursor-pointer rounded px-2 py-1 font-medium text-primary hover:bg-accent"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className="cursor-pointer rounded px-2 py-1 font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              Clear date
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
