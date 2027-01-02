"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { parseAdDate } from "@/lib/dates";
import { friendlyError } from "@/lib/errors";
import { optionalField, requiredField, textField, type ActionState } from "@/lib/forms";
import { createPurchase } from "@/lib/purchases-service";

export async function createPurchaseAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("purchases.entry");
  let purchaseNo = "";
  try {
    const vendorId = requiredField(formData, "vendorId", "Vendor");
    const supplierBillNo = optionalField(formData, "supplierBillNo", 60);
    const dateRaw = requiredField(formData, "date", "Purchase date");
    let adDate: Date;
    try {
      adDate = parseAdDate(dateRaw);
    } catch {
      throw new Error("Purchase date must be a valid date like 2026-12-26.");
    }
    const paymentMode = requiredField(formData, "paymentMode", "Payment mode");
    if (paymentMode !== "CREDIT" && paymentMode !== "CASH" && paymentMode !== "BANK") {
      throw new Error("Choose Credit, Cash or Bank as the payment mode.");
    }
    const bankAccountId =
      paymentMode === "BANK" ? requiredField(formData, "bankAccountId", "Bank account") : null;
    const notes = optionalField(formData, "notes", 1000);

    let parsed: unknown;
    try {
      parsed = JSON.parse(textField(formData, "lines"));
    } catch {
      throw new Error("Could not read the purchase lines. Refresh the page and try again.");
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error("Add at least one purchase line.");
    }
    const lines = parsed.map((raw) => {
      const l = raw as {
        itemId?: unknown;
        qtyMilli?: unknown;
        unitCostPaisa?: unknown;
        batchNo?: unknown;
        expiryDate?: unknown;
      };
      return {
        itemId: String(l.itemId ?? ""),
        qtyMilli: Number(l.qtyMilli ?? 0),
        unitCostPaisa: Number(l.unitCostPaisa ?? 0),
        batchNo: typeof l.batchNo === "string" && l.batchNo.trim() ? l.batchNo.trim() : null,
        expiryDate:
          typeof l.expiryDate === "string" && l.expiryDate.trim() ? l.expiryDate.trim() : null,
      };
    });

    const result = await prisma.$transaction((tx) =>
      createPurchase(tx, {
        vendorId,
        supplierBillNo,
        adDate,
        paymentMode,
        bankAccountId,
        lines,
        notes,
        userId: user.id,
      }),
    );
    purchaseNo = result.purchase.purchaseNo;
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/purchases");
  revalidatePath("/inventory");
  revalidatePath("/inventory/expiry");
  revalidatePath("/till");
  revalidatePath("/");
  redirect(`/purchases?created=${encodeURIComponent(purchaseNo)}`);
}
