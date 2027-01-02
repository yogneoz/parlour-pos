"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import { adToBs, formatBsReadable, parseAdDate } from "@/lib/dates";
import { cn } from "@/lib/utils";

export type BsDateHintResult = { text: string; error: boolean };

/** Text for the BS date that matches an AD date string (YYYY-MM-DD). */
export function bsDateHintFor(value: string | null | undefined): BsDateHintResult {
  const text = String(value ?? "").trim();
  if (!text) return { text: "BS date: —", error: false };
  try {
    const ad = parseAdDate(text);
    return { text: `BS date: ${formatBsReadable(adToBs(ad))} BS`, error: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("BS calendar") || message.includes("BS date is not available")) {
      return {
        text: "BS date: outside the BS calendar. Add the year in Settings → BS Calendar.",
        error: true,
      };
    }
    return { text: "BS date: enter a valid AD date (YYYY-MM-DD).", error: true };
  }
}

/** Small live hint that shows the BS date matching an AD date value. */
export function BsDateHint({
  value,
  className,
}: {
  value: string | null | undefined;
  className?: string;
}) {
  const hint = bsDateHintFor(value);
  return (
    <span
      className={cn(
        "block text-[11px] leading-snug",
        hint.error ? "text-destructive" : "text-muted-foreground",
        className,
      )}
      data-bs-date-hint=""
    >
      {hint.text}
    </span>
  );
}

type DateInputWithBsProps = Omit<React.ComponentProps<typeof Input>, "type"> & {
  /** Input type. Defaults to "date"; the AD input itself stays unchanged. */
  type?: React.HTMLInputTypeAttribute;
  /** Show the BS hint above the input, for bottom-aligned filter rows. */
  hintPosition?: "above" | "below";
  hintClassName?: string;
};

/** AD date input with a BS hint. Works with controlled and uncontrolled inputs. */
export function DateInputWithBs({
  type = "date",
  value,
  defaultValue,
  onChange,
  className,
  hintPosition = "below",
  hintClassName,
  ...props
}: DateInputWithBsProps) {
  const controlled = value !== undefined;
  const [uncontrolled, setUncontrolled] = React.useState(() =>
    defaultValue === undefined || defaultValue === null ? "" : String(defaultValue),
  );
  const current = controlled ? String(value ?? "") : uncontrolled;
  const hint = <BsDateHint value={current} className={hintClassName} />;
  return (
    <span className="flex w-full flex-col gap-0.5">
      {hintPosition === "above" ? hint : null}
      <Input
        {...props}
        type={type}
        className={className}
        {...(controlled ? { value } : { defaultValue })}
        onChange={(e) => {
          if (!controlled) setUncontrolled(e.currentTarget.value);
          onChange?.(e);
        }}
      />
      {hintPosition === "below" ? hint : null}
    </span>
  );
}
