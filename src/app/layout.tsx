import type { Metadata, Viewport } from "next";
import "./globals.css";
import { PwaRegister } from "@/components/pwa-register";

export const metadata: Metadata = {
  title: {
    default: "Parlour POS",
    template: "%s | Parlour POS",
  },
  description:
    "Offline-first POS, inventory and NFRS/NAS accounting for a beauty parlour and retail shop in Nepal.",
  manifest: "/manifest.json",
  applicationName: "Parlour POS",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Parlour POS",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#9d174d",
  width: "device-width",
  initialScale: 1,
};

// Apply the saved theme before first paint so dark mode does not flash light.
const THEME_SCRIPT = `(function(){try{var s=localStorage.getItem("parlour-theme");var d=s==="dark"||(!s&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light";}catch(e){}})();`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full">
        {children}
        <PwaRegister />
      </body>
    </html>
  );
}
