"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/auth/current-user";
import { friendlyError } from "@/lib/errors";
import { textField, type ActionState } from "@/lib/forms";
import { createSale, type SalePaymentInput } from "@/lib/sales-service";

export async function checkoutAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await requirePermission("sales.pos");
  let saleId = "";
  try {
    const raw = textField(formData, "payload");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error("Could not read the bill. Refresh the page and try again.");
    }
    const p = parsed as {
      items?: Array<{
        itemId?: unknown;
        qtyMilli?: unknown;
        lineDiscountPaisa?: unknown;
        staffId?: unknown;
        consumables?: Array<{ itemId?: unknown; qtyMilli?: unknown }>;
      }>;
      customerId?: unknown;
      discountPaisa?: unknown;
      payments?: Array<{
        mode?: unknown;
        amountPaisa?: unknown;
        bankAccountId?: unknown;
        provider?: unknown;
        providerTxnId?: unknown;
        feePaisa?: unknown;
      }>;
      notes?: unknown;
      managerUsername?: unknown;
      managerPin?: unknown;
    };
    if (!Array.isArray(p.items) || !Array.isArray(p.payments)) {
      throw new Error("Bill data is incomplete. Clear the bill and try again.");
    }

    const items = p.items.map((l) => ({
      itemId: String(l.itemId ?? ""),
      qtyMilli: Number(l.qtyMilli ?? 0),
      lineDiscountPaisa: Number(l.lineDiscountPaisa ?? 0),
      staffId: typeof l.staffId === "string" && l.staffId ? l.staffId : null,
      consumables: Array.isArray(l.consumables)
        ? l.consumables.map((c) => ({
            itemId: String(c?.itemId ?? ""),
            qtyMilli: Number(c?.qtyMilli ?? 0),
          }))
        : [],
    }));
    const payments: SalePaymentInput[] = p.payments.map((pay) => ({
      mode: String(pay.mode ?? "") as SalePaymentInput["mode"],
      amountPaisa: Number(pay.amountPaisa ?? 0),
      bankAccountId:
        typeof pay.bankAccountId === "string" && pay.bankAccountId ? pay.bankAccountId : null,
      provider: typeof pay.provider === "string" && pay.provider.trim() ? pay.provider.trim() : null,
      providerTxnId:
        typeof pay.providerTxnId === "string" && pay.providerTxnId.trim()
          ? pay.providerTxnId.trim()
          : null,
      feePaisa: Number(pay.feePaisa ?? 0),
    }));

    const sale = await prisma.$transaction((tx) =>
      createSale(tx, {
        cashierId: user.id,
        customerId: typeof p.customerId === "string" && p.customerId ? p.customerId : null,
        items,
        discountPaisa: Number(p.discountPaisa ?? 0),
        payments,
        notes: typeof p.notes === "string" && p.notes ? p.notes : null,
        managerUsername:
          typeof p.managerUsername === "string" && p.managerUsername.trim()
            ? p.managerUsername.trim()
            : null,
        managerPin:
          typeof p.managerPin === "string" && p.managerPin.trim() ? p.managerPin.trim() : null,
      }),
    );
    saleId = sale.id;
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/");
  revalidatePath("/pos");
  revalidatePath("/sales");
  revalidatePath("/till");
  revalidatePath("/dues");
  revalidatePath("/inventory");
  revalidatePath("/wallet");
  redirect(`/receipt/${saleId}?print=1`);
}
