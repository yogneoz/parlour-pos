import * as React from "react";
import { cn } from "@/lib/utils";

/** Labelled form field wrapper. */
export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={cn("flex flex-col gap-1", className)}>
      <span className="text-xs font-medium leading-none">{label}</span>
      {children}
      {hint ? <span className="text-[11px] leading-snug text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

export function CheckboxField({
  label,
  description,
  checked,
  onChange,
  name,
  disabled = false,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  name: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={cn(
        "flex gap-2 text-sm",
        description ? "items-start" : "items-center",
        disabled && "cursor-not-allowed",
      )}
    >
      <input
        type="checkbox"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className={cn(
          "h-4 w-4 shrink-0 accent-primary",
          description && "mt-0.5",
          disabled && "opacity-60",
        )}
      />
      <span className={cn("flex flex-col gap-0.5", disabled && "opacity-75")}>
        <span className="leading-tight">{label}</span>
        {description ? (
          <span className="text-[11px] leading-snug text-muted-foreground">{description}</span>
        ) : null}
      </span>
    </label>
  );
}

export function FormError({ error }: { error?: string }) {
  if (!error) return null;
  return (
    <p className="rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-destructive sm:col-span-2">
      {error}
    </p>
  );
}
