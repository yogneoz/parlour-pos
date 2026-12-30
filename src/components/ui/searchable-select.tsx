"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type SearchableOption = {
  value: string;
  label: string;
  keywords?: string;
  disabled?: boolean;
};

/**
 * Dropdown with a search box. Works controlled (value + onChange) or uncontrolled
 * (defaultValue + name) inside a normal HTML form.
 */
export function SearchableSelect({
  name,
  value,
  defaultValue,
  onChange,
  options,
  placeholder = "Choose...",
  searchPlaceholder,
  required = false,
  disabled = false,
  className,
  size = "default",
  emptyText = "No matches.",
  "aria-label": ariaLabel,
  id,
}: {
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  size?: "sm" | "md" | "default";
  emptyText?: string;
  "aria-label"?: string;
  id?: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listboxId = `${inputId}-listbox`;
  const controlled = value !== undefined;
  const [internal, setInternal] = useState(defaultValue ?? "");
  const selectedValue = controlled ? (value ?? "") : internal;
  const selected = options.find((o) => o.value === selectedValue) ?? null;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      `${o.label} ${o.keywords ?? ""}`.toLowerCase().includes(q),
    );
  }, [options, query]);

  const choose = (next: string) => {
    if (!controlled) setInternal(next);
    onChange?.(next);
    setOpen(false);
    setQuery("");
    setActiveIndex(-1);
  };

  const clear = () => {
    choose("");
    inputRef.current?.focus();
  };

  const openList = () => {
    if (disabled) return;
    setOpen(true);
    setQuery("");
    const idx = options.findIndex((o) => o.value === selectedValue && !o.disabled);
    setActiveIndex(idx >= 0 ? idx : options.findIndex((o) => !o.disabled));
  };

  const moveActive = (step: number) => {
    if (filtered.length === 0) return;
    let next = activeIndex;
    for (let i = 0; i < filtered.length; i++) {
      next = (next + step + filtered.length) % filtered.length;
      if (!filtered[next]?.disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const heightClass = size === "sm" ? "h-8 text-xs" : size === "md" ? "h-9 text-sm" : "h-10 text-sm";
  const display = open ? query : selected?.label ?? "";

  return (
    <div
      className={cn("relative w-full", className)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOpen(false);
          setQuery("");
        }
      }}
    >
      {name ? <input type="hidden" name={name} value={selectedValue} /> : null}
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-label={ariaLabel}
          aria-required={required || undefined}
          autoComplete="off"
          disabled={disabled}
          value={display}
          placeholder={open ? searchPlaceholder ?? "Type to search..." : selected ? selected.label : placeholder}
          onFocus={openList}
          onClick={() => {
            if (!open) openList();
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (!open) openList();
              else moveActive(1);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              if (open) moveActive(-1);
            } else if (e.key === "Enter") {
              if (open) {
                e.preventDefault();
                const pick = filtered[activeIndex] ?? filtered.find((o) => !o.disabled);
                if (pick && !pick.disabled) choose(pick.value);
              }
            } else if (e.key === "Escape") {
              setOpen(false);
              setQuery("");
            }
          }}
          className={cn(
            "flex w-full rounded-md border border-input bg-card py-1.5 pl-8 pr-8 text-foreground shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
            heightClass,
            open && "ring-2 ring-ring",
          )}
        />
        {!required && selectedValue && !disabled ? (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Clear selection"
            onMouseDown={(e) => e.preventDefault()}
            onClick={clear}
            className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Open options"
            disabled={disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (open) {
                setOpen(false);
                setQuery("");
              } else {
                inputRef.current?.focus();
                openList();
              }
            }}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
        )}
      </div>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute left-0 right-0 z-50 mt-1 overflow-hidden rounded-lg border bg-card shadow-lg"
        >
          {filtered.length === 0 ? (
            <p className="px-3 py-3 text-xs text-muted-foreground">{emptyText}</p>
          ) : (
            <ul className="max-h-60 divide-y overflow-y-auto py-0.5">
              {filtered.map((option, idx) => {
                const isSelected = option.value === selectedValue;
                return (
                  <li key={option.value || "__blank"} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      tabIndex={-1}
                      disabled={option.disabled}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => !option.disabled && setActiveIndex(idx)}
                      onClick={() => !option.disabled && choose(option.value)}
                      className={cn(
                        "flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-accent/60 disabled:cursor-not-allowed disabled:opacity-50",
                        idx === activeIndex && "bg-accent/60",
                        isSelected && "font-semibold text-primary",
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{option.label}</span>
                      {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
