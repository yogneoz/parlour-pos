"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type RefreshButtonProps = React.ComponentProps<typeof Button> & {
  showLabel?: boolean;
  /** "refresh" reloads the current URL. "submit" submits the filter form to recalculate. */
  mode?: "refresh" | "submit";
  /** Form id to submit when the button sits outside its form. */
  formId?: string;
};

/** Recalculate the current page: reload the URL or submit the current filter form. */
export function RefreshButton({
  showLabel = true,
  mode = "refresh",
  formId,
  className,
  disabled,
  ...props
}: RefreshButtonProps) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const submitMode = mode === "submit";
  return (
    <Button
      {...props}
      type={submitMode ? "submit" : "button"}
      form={submitMode ? formId : undefined}
      className={className}
      disabled={submitMode ? disabled : pending || disabled}
      onClick={
        submitMode ? undefined : () => startTransition(() => router.refresh())
      }
      title="Refresh and recalculate"
      aria-label="Refresh and recalculate"
    >
      <RefreshCw className={cn("h-4 w-4", !submitMode && pending && "animate-spin")} />
      {showLabel && <span>Refresh</span>}
    </Button>
  );
}
