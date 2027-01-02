// Shared types between the POS page and the POS terminal client component.

import type { PaymentMode } from "@/lib/sales";

export type PosBatch = {
  id: string;
  batchNo: string;
  expiryDate: string | null;
  expiryBsDate: string | null;
  remainingQtyMilli: number;
  expired: boolean;
};

export type PosConsumable = {
  id: string;
  name: string;
  sku: string | null;
  oldSkus: string[];
  supplierItemCode: string | null;
  barcode: string | null;
  unit: string;
  stockQtyMilli: number;
  batches: PosBatch[];
};

export type PosConsumableDefault = {
  consumableItemId: string;
  defaultQtyMilli: number;
};

export type PosItem = {
  id: string;
  name: string;
  kind: "SERVICE" | "RETAIL_PRODUCT";
  unit: string;
  salePricePaisa: number;
  stockQtyMilli: number;
  sku: string | null;
  oldSkus: string[];
  supplierItemCode: string | null;
  barcode: string | null;
  categoryId: string | null;
  categoryName: string | null;
  consumables: PosConsumableDefault[];
  batches: PosBatch[];
};

export type PosCustomer = {
  id: string;
  name: string;
  phone: string;
  creditLimitPaisa: number;
  creditDays: number;
  walletBalancePaisa: number;
};

export type PosStaff = {
  id: string;
  name: string;
  commissionRateBp: number;
};

export type PosBank = {
  id: string;
  name: string;
  bankName: string;
};

export type PosApprover = {
  id: string;
  username: string;
  name: string;
  role: string;
};

export type PosPaymentPayload = {
  mode: PaymentMode;
  amountPaisa: number;
  bankAccountId: string | null;
  provider: string | null;
  providerTxnId: string | null;
  feePaisa: number;
};

export type PosCheckoutPayload = {
  items: Array<{
    itemId: string;
    qtyMilli: number;
    lineDiscountPaisa: number;
    staffId: string | null;
    consumables: Array<{ itemId: string; qtyMilli: number }>;
  }>;
  customerId: string | null;
  discountPaisa: number;
  payments: PosPaymentPayload[];
  notes: string | null;
  managerUsername: string | null;
  managerPin: string | null;
};
