"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { parseAdDate } from "@/lib/dates";
import { textField, type ActionState } from "@/lib/forms";
import { parseRupeesToPaisa } from "@/lib/money";
import { parseQtyToMilli } from "@/lib/quantity";
import { postOpeningBalances } from "@/lib/opening-service";
import { importCustomersCsv, importItemsCsv, importVendorsCsv } from "@/lib/setup-service";

export async function postOpeningBalancesAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("admin.settings");
  try {
    const customerDues: Array<{ customerId: string; amountPaisa: number }> = [];
    const vendorPayables: Array<{ vendorId: string; amountPaisa: number }> = [];
    const stockItems: Array<{
      itemId: string;
      qtyMilli: number;
      unitCostPaisa: number;
      batchNo: string | null;
      expiryDate: Date | null;
    }> = [];

    for (const [key, value] of formData.entries()) {
      const raw = String(value ?? "").trim();
      if (!raw) continue;
      if (key.startsWith("due_")) {
        const customerId = key.slice("due_".length);
        let amountPaisa: number;
        try {
          amountPaisa = parseRupeesToPaisa(raw);
        } catch {
          throw new Error("Enter a valid customer due amount.");
        }
        customerDues.push({ customerId, amountPaisa });
      } else if (key.startsWith("pay_")) {
        const vendorId = key.slice("pay_".length);
        let amountPaisa: number;
        try {
          amountPaisa = parseRupeesToPaisa(raw);
        } catch {
          throw new Error("Enter a valid vendor payable amount.");
        }
        vendorPayables.push({ vendorId, amountPaisa });
      } else if (key.startsWith("qty_")) {
        const itemId = key.slice("qty_".length);
        let qtyMilli: number;
        try {
          qtyMilli = parseQtyToMilli(raw);
        } catch {
          throw new Error("Enter opening stock quantities as numbers with up to 3 decimals.");
        }
        const costRaw = String(formData.get(`cost_${itemId}`) ?? "").trim();
        if (!costRaw) throw new Error("Enter an opening cost for every item that has opening stock.");
        let unitCostPaisa: number;
        try {
          unitCostPaisa = parseRupeesToPaisa(costRaw);
        } catch {
          throw new Error("Enter a valid opening cost per unit.");
        }
        const batchNo = String(formData.get(`batch_${itemId}`) ?? "").trim();
        if (batchNo.length > 60) throw new Error("Batch number must be at most 60 characters.");
        const expiryRaw = String(formData.get(`expiry_${itemId}`) ?? "").trim();
        let expiryDate: Date | null = null;
        if (expiryRaw) {
          try {
            expiryDate = parseAdDate(expiryRaw);
          } catch {
            throw new Error("Expiry date must be a valid date like 2026-12-31.");
          }
        }
        stockItems.push({ itemId, qtyMilli, unitCostPaisa, batchNo: batchNo || null, expiryDate });
      }
    }

    await prisma.$transaction((tx) =>
      postOpeningBalances(tx, {
        customerDues,
        vendorPayables,
        stockItems,
        userId: user.id,
      }),
    );
  } catch (err) {
    return { error: friendlyError(err, "Could not post opening balances.") };
  }
  revalidatePath("/settings/setup");
  revalidatePath("/", "layout");
  redirect("/settings/setup?saved=opening");
}

export async function importCsvAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("admin.settings");
  let kind = "";
  let created = 0;
  let skipped = 0;
  let importedTotal = 0;
  try {
    kind = textField(formData, "kind");
    if (kind !== "customers" && kind !== "vendors" && kind !== "items") {
      throw new Error("Choose customers, vendors or items to import.");
    }
    let csvText = "";
    const file = formData.get("file");
    if (file instanceof File && file.size > 0) {
      if (file.size > 500_000) throw new Error("CSV file is too large (max 500 KB).");
      csvText = await file.text();
    } else {
      csvText = textField(formData, "csv");
    }
    if (!csvText.trim()) throw new Error("Choose a CSV file or paste CSV rows.");

    const result = await prisma.$transaction((tx) => {
      if (kind === "customers") return importCustomersCsv(tx, csvText, user.id);
      if (kind === "vendors") return importVendorsCsv(tx, csvText, user.id);
      return importItemsCsv(tx, csvText, user.id);
    });
    created = result.created;
    skipped = result.skipped;
    importedTotal = created + skipped;
    if (importedTotal === 0) throw new Error("CSV has no data rows.");
  } catch (err) {
    return { error: friendlyError(err, "Could not import the CSV file.") };
  }
  revalidatePath("/settings/setup");
  revalidatePath("/masters", "layout");
  revalidatePath("/pos");
  revalidatePath("/", "layout");
  redirect(
    `/settings/setup?saved=import&kind=${kind}&created=${created}&skipped=${skipped}`,
  );
}
