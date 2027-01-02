"use client";

import { useActionState, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CalendarDays,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Phone,
  ReceiptText,
  Save,
  Scissors,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  Upload,
  type LucideIcon,
} from "lucide-react";
import { CompanyMark } from "@/components/company-mark";
import { Field, FormError } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { LOGO_PRESETS, logoPresetLabel, logoPresetShort } from "@/lib/company";
import type { ActionState } from "@/lib/forms";
import { formatNPR, paisaToInput, parseRupeesToPaisa, percentBpOfPaisa } from "@/lib/money";
import type { BillingType } from "@/lib/tax";
import { cn } from "@/lib/utils";
import { updateCompanySetupAction } from "./actions";

export type CompanySetupValues = {
  name: string;
  address: string;
  phone: string;
  panNo: string;
  vatNo: string;
  billingType: BillingType;
  vatRatePercent: number;
  legalName: string;
  registrationNo: string;
  tagline: string;
  email: string;
  website: string;
  city: string;
  logoPreset: string;
  logoDataUrl: string;
  discountApprovalThresholdPaisa: number;
};

const PRESET_ICONS: Record<string, LucideIcon> = {
  PARLOUR: Sparkles,
  RETAIL: Store,
  CORPORATE: Building2,
  STUDIO: Scissors,
};

function thresholdPaise(text: string): number | null {
  try {
    const value = parseRupeesToPaisa(text);
    return value >= 0 ? value : null;
  } catch {
    return null;
  }
}

function PresetIcon({ id }: { id: string }) {
  const Icon = PRESET_ICONS[id] ?? Sparkles;
  return <Icon className="h-4 w-4" />;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not read this image."));
    };
    image.src = url;
  });
}

/** Crop to visible pixels, resize to 256 px max, and compress for local storage. */
async function processLogoFile(file: File): Promise<string> {
  const image = await loadImage(file);
  const sourceW = image.naturalWidth;
  const sourceH = image.naturalHeight;
  if (!sourceW || !sourceH) throw new Error("The image has no size.");

  const isPng = file.type === "image/png";
  const sampleScale = Math.min(1, 800 / Math.max(sourceW, sourceH));
  const sampleW = Math.max(1, Math.round(sourceW * sampleScale));
  const sampleH = Math.max(1, Math.round(sourceH * sampleScale));
  const sample = document.createElement("canvas");
  sample.width = sampleW;
  sample.height = sampleH;
  const sampleCtx = sample.getContext("2d", { willReadFrequently: true });
  if (!sampleCtx) throw new Error("Could not process this image.");
  sampleCtx.drawImage(image, 0, 0, sampleW, sampleH);
  const pixels = sampleCtx.getImageData(0, 0, sampleW, sampleH).data;

  const bgR = pixels[0];
  const bgG = pixels[1];
  const bgB = pixels[2];
  let minX = sampleW;
  let minY = sampleH;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < sampleH; y += 1) {
    for (let x = 0; x < sampleW; x += 1) {
      const i = (y * sampleW + x) * 4;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const a = pixels[i + 3];
      let visible = a > 16;
      if (visible && !isPng) {
        visible = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB) > 24;
      }
      if (visible) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    minX = 0;
    minY = 0;
    maxX = sampleW - 1;
    maxY = sampleH - 1;
  }

  const pad = Math.max(2, Math.round(Math.max(maxX - minX + 1, maxY - minY + 1) * 0.03));
  const cropLeft = Math.max(0, minX - pad);
  const cropTop = Math.max(0, minY - pad);
  const cropRight = Math.min(sampleW - 1, maxX + pad);
  const cropBottom = Math.min(sampleH - 1, maxY + pad);
  const scaleX = sourceW / sampleW;
  const scaleY = sourceH / sampleH;
  const sourceX = cropLeft * scaleX;
  const sourceY = cropTop * scaleY;
  const sourceCropW = (cropRight - cropLeft + 1) * scaleX;
  const sourceCropH = (cropBottom - cropTop + 1) * scaleY;

  const maxOut = 256;
  const outScale = Math.min(maxOut / sourceCropW, maxOut / sourceCropH, 1);
  const outW = Math.max(1, Math.round(sourceCropW * outScale));
  const outH = Math.max(1, Math.round(sourceCropH * outScale));
  const output = document.createElement("canvas");
  output.width = outW;
  output.height = outH;
  const outputCtx = output.getContext("2d");
  if (!outputCtx) throw new Error("Could not process this image.");
  outputCtx.imageSmoothingEnabled = true;
  outputCtx.imageSmoothingQuality = "high";
  if (!isPng) {
    outputCtx.fillStyle = "#ffffff";
    outputCtx.fillRect(0, 0, outW, outH);
  }
  outputCtx.drawImage(
    image,
    sourceX,
    sourceY,
    sourceCropW,
    sourceCropH,
    0,
    0,
    outW,
    outH,
  );

  let dataUrl = output.toDataURL(isPng ? "image/png" : "image/jpeg", 0.86);
  if (dataUrl.length > 500_000) {
    dataUrl = output.toDataURL("image/jpeg", 0.72);
  }
  if (dataUrl.length > 500_000) {
    throw new Error("Logo is too large after compression. Use a smaller image.");
  }
  return dataUrl;
}

export function CompanySetupForm({
  profile,
  saved,
  todayLabel,
}: {
  profile: CompanySetupValues;
  saved: boolean;
  todayLabel: string;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(updateCompanySetupAction, {});
  const [form, setForm] = useState<CompanySetupValues>(profile);
  const [vatRate, setVatRate] = useState(
    profile.vatRatePercent > 0 ? String(profile.vatRatePercent) : "13",
  );
  const [discountThreshold, setDiscountThreshold] = useState(
    paisaToInput(profile.discountApprovalThresholdPaisa),
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function update<K extends keyof CompanySetupValues>(key: K, value: CompanySetupValues[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  const activeTaxId = form.billingType === "VAT" ? form.vatNo : form.panNo;
  const thresholdPreview = thresholdPaise(discountThreshold);

  function setActiveTaxId(value: string) {
    setForm((prev) =>
      prev.billingType === "VAT" ? { ...prev, vatNo: value } : { ...prev, panNo: value },
    );
  }

  function setBillingType(next: BillingType) {
    setForm((prev) => ({ ...prev, billingType: next }));
    if (next === "VAT") {
      const rate = Number(vatRate);
      if (!Number.isInteger(rate) || rate < 1 || rate > 100) setVatRate("13");
    }
  }

  function choosePreset(id: string) {
    setForm((prev) => ({ ...prev, logoPreset: id, logoDataUrl: "" }));
    setUploadError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function removeCustomLogo() {
    setForm((prev) => ({ ...prev, logoDataUrl: "" }));
    setUploadError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleLogoFile(file: File | undefined) {
    setUploadError(null);
    if (!file) return;
    if (file.type !== "image/png" && file.type !== "image/jpeg") {
      setUploadError("Choose a PNG or JPG image.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setUploadError("Logo file must be 8 MB or smaller.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setUploading(true);
    try {
      const dataUrl = await processLogoFile(file);
      update("logoDataUrl", dataUrl);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Could not read this image.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  const checks = [
    { label: "Name", ok: form.name.trim().length > 0 },
    { label: "Address", ok: form.address.trim().length > 0 },
    { label: "PAN/VAT", ok: activeTaxId.trim().length > 0 },
  ];
  const requiredDone = checks.every((check) => check.ok);
  const sampleVatPaisa = (() => {
    if (form.billingType !== "VAT") return 0;
    const rate = Number(vatRate);
    if (!Number.isInteger(rate) || rate < 1 || rate > 100) return 0;
    return percentBpOfPaisa(50000, rate * 100);
  })();

  return (
    <form action={formAction} className="mx-auto w-full max-w-7xl space-y-4">
      <div className="overflow-hidden rounded-2xl bg-gradient-to-br from-slate-950 via-slate-900 to-primary p-5 text-white shadow-lg sm:p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wider">
              <span className="rounded-full bg-white/10 px-2.5 py-1 ring-1 ring-white/20">
                System branding &amp; profile
              </span>
              <span className="text-white/60">Master enterprise settings</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Building2 className="mt-0.5 h-6 w-6 shrink-0 text-white/90" />
              <div>
                <h1 className="text-xl font-bold tracking-tight sm:text-2xl">
                  Company Profile &amp; Identity Setup
                </h1>
                <p className="mt-1 max-w-2xl text-xs leading-relaxed text-white/75 sm:text-sm">
                  Configure official company details, registered address, PAN/VAT billing type,
                  logo, contact settings and tax policy. Updates apply to POS billing, purchases,
                  receipts, labels and reports.
                </p>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" className="bg-white text-slate-900 hover:bg-white/90">
              <a href="#profile-form">
                <FileText className="h-4 w-4" /> Profile Form
              </a>
            </Button>
            <Button
              asChild
              size="sm"
              variant="outline"
              className="border-white/25 bg-white/5 text-white hover:bg-white/15 hover:text-white"
            >
              <a href="#live-preview">
                <ReceiptText className="h-4 w-4" /> Live Document Preview
              </a>
            </Button>
          </div>
        </div>
      </div>

      {saved ? (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> Company profile saved. Billing, receipts,
          purchases and reports now use this setup.
        </div>
      ) : null}

      <div
        className={cn(
          "rounded-lg border px-4 py-3",
          requiredDone ? "border-green-200 bg-green-50/80" : "border-amber-200 bg-amber-50/80",
        )}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            {requiredDone ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-700" />
            ) : (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
            )}
            <div>
              <p
                className={cn(
                  "text-sm font-semibold",
                  requiredDone ? "text-green-900" : "text-amber-900",
                )}
              >
                {requiredDone
                  ? "Required profile fields completed"
                  : "Required profile fields incomplete"}
              </p>
              <p
                className={cn(
                  "text-xs leading-relaxed",
                  requiredDone ? "text-green-800/80" : "text-amber-800",
                )}
              >
                Company Name, Registered Address, and PAN/VAT Tax ID Number are required for
                official billing and reporting.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {checks.map((check) => (
              <span
                key={check.label}
                className={cn(
                  "rounded-md px-2 py-1 text-[11px] font-medium",
                  check.ok ? "bg-green-100 text-green-900" : "bg-amber-100 text-amber-900",
                )}
              >
                {check.label}: {check.ok ? "OK" : "Needed"}
              </span>
            ))}
          </div>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-2.5">
              <CalendarDays className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
              <div>
                <CardTitle className="text-base">Reporting calendar</CardTitle>
                <CardDescription>
                  Which calendar the books are reported in, and the zone used to format timestamps
                  on screen and in exports. BS dates always stay linked to the same AD posting
                  date.
                </CardDescription>
              </div>
            </div>
            <Badge variant="secondary" className="w-fit shrink-0">
              Fixed in this app
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="flex items-start gap-3 rounded-lg border bg-background/60 p-3">
            <input
              type="checkbox"
              checked
              readOnly
              disabled
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <span>
              <span className="block text-sm font-medium">
                Dual-date reporting: AD and Bikram Sambat (BS) together
              </span>
              <span className="block text-xs leading-relaxed text-muted-foreground">
                Always on. Every voucher, bill, receipt and report stores and prints both AD and
                BS dates.
              </span>
            </span>
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Default calendar">
              <Input value="AD — Gregorian + BS (dual date)" readOnly className="bg-muted/50" />
            </Field>
            <Field label="Business time zone">
              <Input value="Asia/Kathmandu (NPT, UTC+05:45)" readOnly className="bg-muted/50" />
            </Field>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <Card id="profile-form" className="scroll-mt-24">
            <CardHeader className="pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Building2 className="h-4 w-4 text-primary" /> 1. Primary company details{" "}
                  <span className="text-destructive">*</span>
                </CardTitle>
                <Badge variant="outline" className="text-[10px] uppercase tracking-wide">
                  Legal credentials
                </Badge>
              </div>
              <CardDescription>
                Required fields are marked with *. The active billing type decides the tax policy
                for every operation.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Company Name *"
                className="sm:col-span-2"
                hint="Shown in the app header, POS, receipts and reports."
              >
                <Input
                  name="name"
                  value={form.name}
                  onChange={(e) => update("name", e.target.value)}
                  maxLength={120}
                  placeholder="e.g. Shree Beauty Parlour & Store"
                  required
                />
              </Field>
              <Field
                label="Registered Office Address *"
                className="sm:col-span-2"
                hint="Use the address printed on official bills (for example Kathmandu, Nepal)."
              >
                <Input
                  name="address"
                  value={form.address}
                  onChange={(e) => update("address", e.target.value)}
                  maxLength={200}
                  placeholder="Kathmandu, Nepal"
                  required
                />
              </Field>

              <div className="space-y-2 sm:col-span-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-medium leading-none">
                    Billing type (tax payer type) <span className="text-destructive">*</span>
                  </p>
                  <Badge variant={form.billingType === "VAT" ? "default" : "secondary"}>
                    {form.billingType === "VAT" ? "VAT taxpayer" : "PAN taxpayer"}
                  </Badge>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label
                    className={cn(
                      "flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors",
                      form.billingType === "PAN"
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "hover:bg-muted/40",
                    )}
                  >
                    <input
                      type="radio"
                      name="billingType"
                      value="PAN"
                      checked={form.billingType === "PAN"}
                      onChange={() => setBillingType("PAN")}
                      className="mt-1 h-4 w-4 accent-primary"
                    />
                    <span>
                      <span className="block text-sm font-semibold">PAN registered</span>
                      <span className="block text-xs leading-relaxed text-muted-foreground">
                        No VAT on sales or purchases. Bills print as PAN Invoice with PAN No. VAT
                        Returns is off.
                      </span>
                    </span>
                  </label>
                  <label
                    className={cn(
                      "flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors",
                      form.billingType === "VAT"
                        ? "border-primary bg-primary/5 ring-1 ring-primary"
                        : "hover:bg-muted/40",
                    )}
                  >
                    <input
                      type="radio"
                      name="billingType"
                      value="VAT"
                      checked={form.billingType === "VAT"}
                      onChange={() => setBillingType("VAT")}
                      className="mt-1 h-4 w-4 accent-primary"
                    />
                    <span>
                      <span className="block text-sm font-semibold">VAT registered</span>
                      <span className="block text-xs leading-relaxed text-muted-foreground">
                        VAT is added to sales and input VAT on purchases. Bills print as Tax
                        Invoice. VAT Returns is on.
                      </span>
                    </span>
                  </label>
                </div>
              </div>

              <Field
                label={form.billingType === "VAT" ? "VAT Tax ID Number *" : "PAN Tax ID Number *"}
                hint={
                  form.billingType === "VAT"
                    ? "Printed on tax invoices. Required for VAT billing."
                    : "Printed on PAN invoices. Required for PAN billing."
                }
              >
                {form.billingType === "VAT" ? (
                  <>
                    <input type="hidden" name="panNo" value={form.panNo} />
                    <Input
                      name="vatNo"
                      value={form.vatNo}
                      onChange={(e) => setActiveTaxId(e.target.value)}
                      maxLength={30}
                      placeholder="e.g. 30000000"
                      required
                    />
                  </>
                ) : (
                  <>
                    <Input
                      name="panNo"
                      value={form.panNo}
                      onChange={(e) => setActiveTaxId(e.target.value)}
                      maxLength={30}
                      placeholder="e.g. 30000000"
                      required
                    />
                    <input type="hidden" name="vatNo" value={form.vatNo} />
                  </>
                )}
              </Field>
              <Field label="Company Registration Number" hint="Optional. For example REG-2075-88412.">
                <Input
                  name="registrationNo"
                  value={form.registrationNo}
                  onChange={(e) => update("registrationNo", e.target.value)}
                  maxLength={60}
                  placeholder="e.g. REG-2075-88412"
                />
              </Field>
              <Field label="Full Registered Legal Entity Name" hint="Optional. Used on formal documents.">
                <Input
                  name="legalName"
                  value={form.legalName}
                  onChange={(e) => update("legalName", e.target.value)}
                  maxLength={160}
                  placeholder="e.g. Shree Beauty Parlour Pvt. Ltd."
                />
              </Field>
              <Field
                label="Tagline / Business Motto"
                hint="Optional. Shown under the company name on the badge and receipt."
              >
                <Input
                  name="tagline"
                  value={form.tagline}
                  onChange={(e) => update("tagline", e.target.value)}
                  maxLength={120}
                  placeholder="e.g. Care you can trust"
                />
              </Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Phone className="h-4 w-4 text-primary" /> 2. Contact information &amp;
                  financial settings
                </CardTitle>
                <Badge variant="outline" className="text-[10px] uppercase tracking-wide">
                  Comms &amp; currency
                </Badge>
              </div>
              <CardDescription>
                Contact details print on receipts. Currency and number format follow the app-wide
                Nepal setup.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Contact Phone Number(s)">
                  <Input
                    name="phone"
                    value={form.phone}
                    onChange={(e) => update("phone", e.target.value)}
                    maxLength={30}
                    placeholder="+977-1-4000000"
                  />
                </Field>
                <Field label="Support / Official Email">
                  <Input
                    name="email"
                    type="email"
                    value={form.email}
                    onChange={(e) => update("email", e.target.value)}
                    maxLength={120}
                    placeholder="info@example.com"
                  />
                </Field>
                <Field label="Website Domain">
                  <Input
                    name="website"
                    value={form.website}
                    onChange={(e) => update("website", e.target.value)}
                    maxLength={160}
                    placeholder="e.g. https://example.com"
                  />
                </Field>
                <Field label="City / Municipality">
                  <Input
                    name="city"
                    value={form.city}
                    onChange={(e) => update("city", e.target.value)}
                    maxLength={80}
                    placeholder="Kathmandu"
                  />
                </Field>
                <Field label="Currency Code (ISO 4217)">
                  <Input value="NPR" readOnly className="bg-muted/50" />
                </Field>
                <Field label="Currency Symbol">
                  <Input value="Rs." readOnly className="bg-muted/50" />
                </Field>
                <Field label="Number Format Locale">
                  <Input value="Standard grouping (1,234,567.89)" readOnly className="bg-muted/50" />
                </Field>
                <Field label="Symbol Position">
                  <Input value="Before amount" readOnly className="bg-muted/50" />
                </Field>
                <Field label="Decimal Places">
                  <Input value="2" readOnly className="bg-muted/50" />
                </Field>
              </div>

              <div className="rounded-lg border bg-muted/30 p-3">
                <p className="text-sm font-medium">Live formatting preview</p>
                <div className="mt-2 grid gap-3 text-xs sm:grid-cols-3">
                  <div>
                    <p className="text-muted-foreground">Whole number</p>
                    <p className="font-mono font-semibold">{formatNPR(123456700)}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">With decimals</p>
                    <p className="font-mono font-semibold">{formatNPR(123456789)}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Negative</p>
                    <p className="font-mono font-semibold text-destructive">
                      {formatNPR(-9876540)}
                    </p>
                  </div>
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Nepal rupee (NPR), symbol Rs., 2 decimal places. Amount formatting stays the same
                  on screen, receipts and reports.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Default Tax Rate (%)"
                  hint={
                    form.billingType === "VAT"
                      ? "Whole number, 1 to 100. Added on top of sales prices and purchase bills."
                      : "PAN billing has no VAT. The tax rate stays 0.00%."
                  }
                >
                  <Input
                    name="vatRatePercent"
                    value={form.billingType === "VAT" ? vatRate : "0.00"}
                    onChange={(e) => setVatRate(e.target.value)}
                    readOnly={form.billingType !== "VAT"}
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="13"
                    className={
                      form.billingType === "VAT"
                        ? "font-mono"
                        : "bg-muted/50 font-mono text-muted-foreground"
                    }
                  />
                </Field>
                <div className="flex items-end">
                  <p className="rounded-lg border bg-background/60 p-3 text-xs leading-relaxed text-muted-foreground">
                    {form.billingType === "VAT"
                      ? `VAT policy: ${vatRate || "0"}% is added to taxable sales and purchases. Sales print as Tax Invoice.`
                      : "PAN policy: no output VAT on sales and no input VAT on purchases. Sales print as PAN Invoice."}
                  </p>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Discount approval threshold per bill (Rs.)"
                  hint={
                    thresholdPreview && thresholdPreview > 0
                      ? `Discounts up to ${formatNPR(thresholdPreview)} per bill need no approval. Larger discounts need the Discount Approval permission or an approver PIN.`
                      : "0 means every discount needs the Discount Approval permission or an approver PIN."
                  }
                >
                  <Input
                    name="discountApprovalThresholdPaisa"
                    value={discountThreshold}
                    onChange={(e) => setDiscountThreshold(e.target.value)}
                    inputMode="decimal"
                    maxLength={16}
                    placeholder="0.00"
                    className="font-mono"
                  />
                </Field>
                <div className="flex items-end">
                  <p className="rounded-lg border bg-background/60 p-3 text-xs leading-relaxed text-muted-foreground">
                    A Cashier can give a discount up to this amount alone. A larger discount
                    needs a user with Discount Approval. The limit is checked on the total of line
                    and bill discounts.
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs leading-relaxed text-muted-foreground">
              Saving writes an audit entry and applies the new setup everywhere. Posted bills keep
              the VAT amounts saved when they were posted.
            </p>
            <SubmitButton pendingText="Saving..." className="h-11 w-full sm:w-auto sm:min-w-64">
              <Save className="h-4 w-4" /> Save &amp; Apply Company Setup
            </SubmitButton>
          </div>
          <FormError error={state.error} />
        </div>

        <div className="space-y-5 xl:sticky xl:top-20 xl:self-start">
          <Card>
            <CardHeader className="pb-4">
              <CardTitle className="flex items-center gap-2 text-base">
                <ImageIcon className="h-4 w-4 text-primary" /> Logo &amp; visual icon
              </CardTitle>
              <CardDescription>
                Used in the app sidebar and printed on receipts when uploaded.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/30 p-4 text-center">
                <CompanyMark
                  name={form.name.trim() || "Company"}
                  logoPreset={form.logoPreset}
                  logoDataUrl={form.logoDataUrl}
                  className="h-16 w-16 rounded-2xl"
                />
                <p className="text-sm font-semibold">
                  {form.logoDataUrl
                    ? "Custom uploaded logo"
                    : `Preset emblem: ${logoPresetShort(form.logoPreset)}`}
                </p>
                <p className="text-xs text-muted-foreground">
                  {form.logoDataUrl
                    ? "Remove it to use a preset emblem again."
                    : logoPresetLabel(form.logoPreset)}
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-sm font-medium">Select system logo preset</p>
                <div className="grid grid-cols-2 gap-2">
                  {LOGO_PRESETS.map((preset) => {
                    const active = !form.logoDataUrl && form.logoPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => choosePreset(preset.id)}
                        className={cn(
                          "flex items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-xs font-medium transition-colors",
                          active
                            ? "border-primary bg-primary/5 ring-1 ring-primary"
                            : "hover:bg-muted/50",
                        )}
                      >
                        <span
                          className={cn(
                            "flex h-7 w-7 shrink-0 items-center justify-center rounded-md",
                            active
                              ? "bg-primary text-primary-foreground"
                              : "bg-muted text-muted-foreground",
                          )}
                        >
                          <PresetIcon id={preset.id} />
                        </span>
                        <span className="leading-tight">{preset.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-sm font-medium">Upload custom logo (PNG / JPG)</p>
                <input
                  ref={fileInputRef}
                  id="company-logo-file"
                  type="file"
                  accept="image/png,image/jpeg"
                  className="sr-only"
                  onChange={(e) => void handleLogoFile(e.target.files?.[0])}
                  disabled={uploading}
                />
                <label
                  htmlFor="company-logo-file"
                  className={cn(
                    "flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-input bg-card px-3 text-sm font-medium shadow-sm transition-colors hover:bg-accent",
                    uploading && "pointer-events-none opacity-60",
                  )}
                >
                  <Upload className="h-4 w-4" />{" "}
                  {uploading
                    ? "Processing image..."
                    : form.logoDataUrl
                      ? "Replace logo file"
                      : "Browse file..."}
                </label>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  The image is cropped to its visible bounds, resized to at most 256 px and
                  compressed. Aspect ratio is kept. Choosing a preset replaces the custom logo.
                </p>
                {uploadError ? (
                  <p className="rounded-md bg-red-50 px-3 py-2 text-xs text-destructive">
                    {uploadError}
                  </p>
                ) : null}
                {form.logoDataUrl ? (
                  <Button type="button" variant="outline" size="sm" onClick={removeCustomLogo}>
                    <Trash2 className="h-3.5 w-3.5" /> Remove custom logo
                  </Button>
                ) : null}
              </div>
              <input type="hidden" name="logoPreset" value={form.logoPreset} />
              <input type="hidden" name="logoDataUrl" value={form.logoDataUrl} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="h-4 w-4 text-primary" /> Live corporate header badge
                </CardTitle>
                <Badge variant="success" className="text-[10px]">
                  Realtime sync
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <div className="space-y-3 rounded-lg border bg-background/60 p-3">
                <div className="flex items-start gap-3">
                  <CompanyMark
                    name={form.name.trim() || "Company"}
                    logoPreset={form.logoPreset}
                    logoDataUrl={form.logoDataUrl}
                    className="h-10 w-10"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">
                      {form.name.trim() || "Company name"}
                    </p>
                    {form.tagline.trim() ? (
                      <p className="truncate text-xs text-primary">{form.tagline.trim()}</p>
                    ) : null}
                    <p className="truncate text-[11px] text-muted-foreground">
                      {[form.city.trim(), form.address.trim()].filter(Boolean).join(", ") ||
                        "City, address"}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 border-t pt-2 text-[11px]">
                  <div>
                    <p className="uppercase tracking-wide text-muted-foreground">
                      {form.billingType === "VAT" ? "VAT ID" : "PAN ID"}
                    </p>
                    <p className="font-mono font-semibold text-primary">
                      {activeTaxId.trim() || "Not set"}
                    </p>
                  </div>
                  <div>
                    <p className="uppercase tracking-wide text-muted-foreground">Reg. number</p>
                    <p className="font-mono font-semibold">{form.registrationNo.trim() || "N/A"}</p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card id="live-preview" className="scroll-mt-24">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <ReceiptText className="h-4 w-4 text-primary" /> Live document preview
              </CardTitle>
              <CardDescription>
                Sample receipt using the current form values. {todayLabel}.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2 rounded-lg border bg-white p-4 font-mono text-[11px] text-slate-900 shadow-sm">
                <div className="text-center">
                  <p className="text-sm font-bold uppercase tracking-wide">
                    {form.name.trim() || "Company name"}
                  </p>
                  {form.tagline.trim() ? (
                    <p className="text-[10px] text-slate-500">{form.tagline.trim()}</p>
                  ) : null}
                  <p className="text-[10px] text-slate-500">
                    {form.address.trim() || "Registered address"}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {form.billingType === "VAT" ? "VAT No." : "PAN No."}{" "}
                    {activeTaxId.trim() || "Not set"}
                  </p>
                </div>
                <div className="border-y border-dashed py-1.5 text-center text-[10px] font-bold uppercase tracking-[0.16em]">
                  {form.billingType === "VAT" ? "Tax Invoice" : "PAN Invoice"}
                </div>
                <div className="flex justify-between">
                  <span>Sample hair cut service</span>
                  <span>{formatNPR(50000)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{formatNPR(50000)}</span>
                </div>
                {form.billingType === "VAT" ? (
                  <div className="flex justify-between">
                    <span>VAT ({vatRate || "0"}%)</span>
                    <span>{formatNPR(sampleVatPaisa)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between border-t pt-1.5 text-xs font-bold">
                  <span>Total</span>
                  <span>{formatNPR(50000 + sampleVatPaisa)}</span>
                </div>
                <p className="pt-1 text-center text-[9px] text-slate-500">
                  {form.billingType === "VAT"
                    ? "VAT is added on top of the taxable value."
                    : "PAN billing: no VAT is added."}
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </form>
  );
}
