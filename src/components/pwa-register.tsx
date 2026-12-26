"use client";

import { useEffect } from "react";

/** Registers the local service worker for offline shell caching. */
export function PwaRegister() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    if (window.location.protocol !== "https:" && window.location.hostname !== "localhost") {
      // Service workers also work on plain HTTP for LAN origins in Chromium when served on localhost only.
      // On a LAN IP over HTTP, browsers may refuse SW; the app still works online on the LAN.
    }
    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Registration failure must never break the app.
      });
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }, []);
  return null;
}
