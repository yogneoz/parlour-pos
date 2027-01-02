"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

const THEME_KEY = "parlour-theme";
const themeListeners = new Set<() => void>();

function readThemeSnapshot(): boolean {
  return document.documentElement.classList.contains("dark");
}

function subscribeTheme(listener: () => void): () => void {
  themeListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    themeListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function setTheme(dark: boolean): void {
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  try {
    window.localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
  } catch {
    // Storage can fail in private mode. The theme still applies for this session.
  }
  themeListeners.forEach((listener) => listener());
}

/** Toggle light and dark theme. The choice is saved in the browser. */
export function ThemeToggle() {
  const dark = React.useSyncExternalStore(subscribeTheme, readThemeSnapshot, () => false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-8 w-8"
      onClick={() => setTheme(!dark)}
      title={dark ? "Switch to light mode" : "Switch to dark mode"}
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </Button>
  );
}
