"use client";

import { useEffect } from "react";

/** Registers the local service worker when the page is in a secure context (HTTPS or localhost). */
export function PwaRegister() {
  useEffect(() => {
    // Browsers block service workers on plain HTTP LAN addresses; skip quietly there.
    if (!window.isSecureContext || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Registration failure must never break the app.
    });
  }, []);
  return null;
}
