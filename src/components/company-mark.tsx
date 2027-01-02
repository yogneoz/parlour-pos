import { Building2, Scissors, Sparkles, Store, type LucideIcon } from "lucide-react";
import { normalizeLogoPreset } from "@/lib/company";
import { cn } from "@/lib/utils";

const PRESET_ICONS: Record<string, LucideIcon> = {
  PARLOUR: Sparkles,
  RETAIL: Store,
  CORPORATE: Building2,
  STUDIO: Scissors,
};

export function CompanyMark({
  name,
  logoPreset,
  logoDataUrl,
  className,
}: {
  name: string;
  logoPreset?: string | null;
  logoDataUrl?: string | null;
  className?: string;
}) {
  const customLogo = (logoDataUrl ?? "").trim();
  if (customLogo) {
    return (
      <span
        role="img"
        aria-label={`${name} logo`}
        className={cn(
          "inline-flex h-10 w-10 shrink-0 rounded-lg border bg-white bg-contain bg-center bg-no-repeat shadow-sm",
          className,
        )}
        style={{ backgroundImage: `url("${customLogo}")` }}
      />
    );
  }
  const Icon = PRESET_ICONS[normalizeLogoPreset(logoPreset)] ?? Sparkles;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-md shadow-rose-900/20",
        className,
      )}
    >
      <Icon className="h-1/2 w-1/2" />
    </span>
  );
}
