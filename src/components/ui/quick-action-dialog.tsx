"use client";

import { useEffect, useId, useRef } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Quick action pop-up used the same way in browser, mobile and PWA.
 *
 * Uses the native <dialog> element with showModal() for focus trapping, an inert
 * background, and keyboard support. The dialog is opened from a URL query value and
 * closes by replacing the URL with the page URL, so the Back button, Escape, the backdrop
 * and the close button all behave the same way. The form body scrolls on small screens.
 */
export function QuickActionDialog({
  title,
  description,
  closeHref,
  children,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  closeHref: string;
  children: React.ReactNode;
  className?: string;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const router = useRouter();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
      if (dialog.open) {
        if (typeof dialog.close === "function") dialog.close();
        else dialog.removeAttribute("open");
      }
    };
  }, []);

  const close = () => {
    const dialog = dialogRef.current;
    if (dialog?.open) {
      if (typeof dialog.close === "function") dialog.close();
      else dialog.removeAttribute("open");
    }
    router.replace(closeHref, { scroll: false });
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-modal="true"
      data-quick-action-dialog=""
      className={cn(
        "no-print m-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-1rem)] max-w-2xl overflow-hidden rounded-lg border bg-card p-0 text-card-foreground shadow-2xl backdrop:bg-slate-950/60 backdrop:backdrop-blur-[2px]",
        className,
      )}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <div className="flex items-start justify-between gap-3 border-b px-4 py-2.5">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold tracking-tight">
              {title}
            </h2>
            {description ? (
              <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{description}</p>
            ) : null}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-mr-1.5 -mt-0.5 h-7 w-7 shrink-0"
            onClick={close}
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="overscroll-contain overflow-y-auto px-4 py-3">{children}</div>
      </div>
    </dialog>
  );
}
