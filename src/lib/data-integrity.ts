// Whole-project data integrity checks.
// Runs read-only queries against the caller's Prisma transaction/client and returns
// issues for broken accounting links, party tags, sub-ledgers, stock, wallets,
// payroll, academy fees, QR settlements and till cash.

import type { Tx } from "@/lib/accounting/post";
import { CODES } from "@/lib/coa";
import { expectedCashPaisa } from "@/lib/till";

export type IntegrityIssue = {
  code: string;
  message: string;
  ref?: string;
};

export type IntegrityReport = {
  ok: boolean;
  issues: IntegrityIssue[];
};

const CONTROL_ACCOUNT_PARTY: Record<string, string> = {
  [CODES.RECEIVABLE]: "CUSTOMER",
  [CODES.PAYABLE]: "VENDOR",
  [CODES.CUSTOMER_ADVANCES]: "CUSTOMER",
  [CODES.STAFF_ADVANCES]: "STAFF",
  [CODES.COMMISSION_PAYABLE]: "STAFF",
  [CODES.SALARY_PAYABLE]: "STAFF",
  [CODES.STUDENT_RECEIVABLE]: "STUDENT",
  [CODES.STUDENT_ADVANCES]: "STUDENT",
};

const PARTY_TYPES = ["CUSTOMER", "VENDOR", "STAFF", "STUDENT"] as const;
type PartyTagType = (typeof PARTY_TYPES)[number];

function isInt(value: number): boolean {
  return Number.isInteger(value);
}

export async function collectDataIntegrityIssues(db: Tx): Promise<IntegrityReport> {
  const issues: IntegrityIssue[] = [];
  const add = (code: string, message: string, ref?: string) => {
    issues.push(ref ? { code, message, ref } : { code, message });
  };

  const [
    accounts,
    vouchers,
    customers,
    vendors,
    staff,
    students,
    sales,
    purchases,
    dueReceipts,
    vendorPayments,
    salesReturns,
    purchaseReturns,
    stockAdjustments,
    stocktakes,
    stockMovements,
    items,
    batches,
    stockBatchMovements,
    walletTransactions,
    customerWallets,
    staffAdvances,
    staffAdvanceRepayments,
    staffPayments,
    payrollRuns,
    enrollments,
    feeReceipts,
    feeAdjustments,
    settlements,
    tillSessions,
    bankAccounts,
  ] = await Promise.all([
    db.account.findMany({ select: { id: true, code: true, name: true } }),
    db.voucher.findMany({
      include: {
        lines: {
          select: {
            id: true,
            accountId: true,
            debitPaisa: true,
            creditPaisa: true,
            partyType: true,
            partyId: true,
          },
        },
      },
    }),
    db.customer.findMany({ select: { id: true, name: true } }),
    db.vendor.findMany({ select: { id: true, name: true } }),
    db.staff.findMany({ select: { id: true, name: true } }),
    db.student.findMany({ select: { id: true, name: true } }),
    db.sale.findMany({
      include: {
        items: true,
        payments: true,
      },
    }),
    db.purchase.findMany({ include: { lines: true } }),
    db.dueReceipt.findMany(),
    db.vendorPayment.findMany(),
    db.salesReturn.findMany({ include: { lines: true } }),
    db.purchaseReturn.findMany({ include: { lines: true } }),
    db.stockAdjustment.findMany(),
    db.stocktake.findMany({ include: { lines: true } }),
    db.stockMovement.findMany(),
    db.item.findMany({
      select: {
        id: true,
        kind: true,
        name: true,
        stockQtyMilli: true,
        stockValuePaisa: true,
      },
    }),
    db.itemBatch.findMany({
      select: { id: true, itemId: true, qtyMilli: true, remainingQtyMilli: true, batchNo: true },
    }),
    db.stockBatchMovement.findMany({
      select: { stockMovementId: true, batchId: true, qtyMilli: true },
    }),
    db.walletTransaction.findMany({ orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    db.customerWallet.findMany(),
    db.staffAdvance.findMany(),
    db.staffAdvanceRepayment.findMany(),
    db.staffPayment.findMany(),
    db.payrollRun.findMany({ include: { lines: true } }),
    db.enrollment.findMany(),
    db.studentFeeReceipt.findMany(),
    db.feeAdjustment.findMany(),
    db.paymentSettlement.findMany(),
    db.tillSession.findMany({ include: { movements: true } }),
    db.bankAccount.findMany({
      select: { id: true, name: true, type: true, accountId: true, active: true },
    }),
  ]);

  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const accountIdByCode = new Map(accounts.map((a) => [a.code, a.id]));
  const voucherById = new Map(vouchers.map((v) => [v.id, v]));
  const partyIds: Record<PartyTagType, Set<string>> = {
    CUSTOMER: new Set(customers.map((c) => c.id)),
    VENDOR: new Set(vendors.map((v) => v.id)),
    STAFF: new Set(staff.map((s) => s.id)),
    STUDENT: new Set(students.map((s) => s.id)),
  };
  const bankById = new Map(bankAccounts.map((b) => [b.id, b]));
  const qrBankByAccountId = new Map(
    bankAccounts
      .filter((b) => b.type === "QR_SETTLEMENT")
      .map((b) => [b.accountId, b] as const),
  );

  const netDebit = (
    voucherId: string | null | undefined,
    accountCode: string,
    party?: { type: PartyTagType; id: string },
  ): number => {
    if (!voucherId) return 0;
    const voucher = voucherById.get(voucherId);
    if (!voucher) return 0;
    return voucher.lines.reduce((sum, line) => {
      const account = accountById.get(line.accountId);
      if (!account || account.code !== accountCode) return sum;
      if (party && (line.partyType !== party.type || line.partyId !== party.id)) return sum;
      return sum + line.debitPaisa - line.creditPaisa;
    }, 0);
  };
  const netCredit = (
    voucherId: string | null | undefined,
    accountCode: string,
    party?: { type: PartyTagType; id: string },
  ): number => -netDebit(voucherId, accountCode, party);
  const bankLedgerCode = (bankAccountId: string | null | undefined): string | null => {
    const bank = bankAccountId ? bankById.get(bankAccountId) : undefined;
    const account = bank ? accountById.get(bank.accountId) : undefined;
    return account?.code ?? null;
  };
  const checkMoneySide = (input: {
    voucherId: string | null | undefined;
    mode: string;
    bankAccountId?: string | null;
    amountPaisa: number;
    incoming: boolean;
    label: string;
    ref: string;
    bankCode: string;
    glCode: string;
    modeCode: string;
  }) => {
    if (input.mode === "CASH") {
      const actual = input.incoming
        ? netDebit(input.voucherId, CODES.CASH_TILL)
        : netCredit(input.voucherId, CODES.CASH_TILL);
      if (actual !== input.amountPaisa) {
        add(input.glCode, `${input.label} does not match the Cash in Till line`, input.ref);
      }
      return;
    }
    if (input.mode === "BANK") {
      const code = bankLedgerCode(input.bankAccountId);
      if (!code) {
        add(input.bankCode, `${input.label} has no usable bank account`, input.ref);
        return;
      }
      const actual = input.incoming
        ? netDebit(input.voucherId, code)
        : netCredit(input.voucherId, code);
      if (actual !== input.amountPaisa) {
        add(input.glCode, `${input.label} does not match its bank ledger line`, input.ref);
      }
      return;
    }
    add(input.modeCode, `${input.label} has an unknown payment mode`, input.ref);
  };

  // ---------------------------------------------------------------------------
  // Vouchers and party tags
  // ---------------------------------------------------------------------------
  const originByReversalId = new Map<string, string>();
  for (const voucher of vouchers) {
    if (voucher.reversedById) originByReversalId.set(voucher.reversedById, voucher.id);
  }

  for (const voucher of vouchers) {
    const tag = `${voucher.voucherNo} (${voucher.id})`;
    if (voucher.lines.length < 2) {
      add("VOUCHER_LINES", `Voucher has fewer than two lines: ${voucher.voucherNo}`, voucher.id);
    }
    let debit = 0;
    let credit = 0;
    for (const line of voucher.lines) {
      if (
        !isInt(line.debitPaisa) ||
        !isInt(line.creditPaisa) ||
        line.debitPaisa < 0 ||
        line.creditPaisa < 0 ||
        (line.debitPaisa === 0 && line.creditPaisa === 0) ||
        (line.debitPaisa > 0 && line.creditPaisa > 0)
      ) {
        add("VOUCHER_LINE_AMOUNT", `Voucher has an invalid line amount: ${voucher.voucherNo}`, line.id);
      }
      debit += line.debitPaisa;
      credit += line.creditPaisa;
      const account = accountById.get(line.accountId);
      if (!account) {
        add("VOUCHER_ACCOUNT", `Voucher line refers to a missing account: ${voucher.voucherNo}`, line.id);
        continue;
      }
      const hasType = line.partyType !== null && line.partyType !== "";
      const hasId = line.partyId !== null && line.partyId !== "";
      if (hasType !== hasId) {
        add("PARTY_TAG_PARTIAL", `Voucher line has a partial party tag: ${voucher.voucherNo}`, line.id);
      }
      if (hasType) {
        if (!(PARTY_TYPES as readonly string[]).includes(line.partyType as string)) {
          add("PARTY_TAG_TYPE", `Voucher line has an unknown party type: ${voucher.voucherNo}`, line.id);
        } else if (hasId && !partyIds[line.partyType as PartyTagType].has(line.partyId as string)) {
          add(
            "PARTY_TAG_MISSING",
            `Voucher line refers to a missing ${String(line.partyType).toLowerCase()}: ${voucher.voucherNo}`,
            line.id,
          );
        }
      }
      const required = CONTROL_ACCOUNT_PARTY[account.code];
      if (required && (line.partyType !== required || !hasId)) {
        add(
          "CONTROL_ACCOUNT_TAG",
          `Account ${account.code} line needs a ${required} party tag: ${voucher.voucherNo}`,
          line.id,
        );
      }
    }
    if (debit !== credit) {
      add("VOUCHER_IMBALANCE", `Voucher debit and credit totals differ: ${tag}`, voucher.id);
    }
    if (voucher.totalPaisa !== debit) {
      add("VOUCHER_TOTAL", `Voucher total does not match its lines: ${voucher.voucherNo}`, voucher.id);
    }
    if (voucher.status === "REVERSED" && !voucher.reversedById) {
      add("VOUCHER_REVERSAL_LINK", `Reversed voucher has no reversal link: ${voucher.voucherNo}`, voucher.id);
    }
    if (voucher.reversedById) {
      const reversal = voucherById.get(voucher.reversedById);
      if (!reversal || reversal.type !== "REVERSAL") {
        add("VOUCHER_REVERSAL_LINK", `Reversed voucher points to a missing reversal: ${voucher.voucherNo}`, voucher.id);
      }
    }
    if (voucher.type === "REVERSAL" && voucher.status !== "REVERSED") {
      const originId = originByReversalId.get(voucher.id);
      const origin = originId ? voucherById.get(originId) : undefined;
      if (!origin || origin.status !== "REVERSED" || origin.reversedById !== voucher.id) {
        add("VOUCHER_REVERSAL_LINK", `Reversal voucher has no matching original: ${voucher.voucherNo}`, voucher.id);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Sales, purchases, receipts and payments
  // ---------------------------------------------------------------------------
  const saleById = new Map(sales.map((s) => [s.id, s]));
  const purchaseById = new Map(purchases.map((p) => [p.id, p]));
  const saleItemById = new Map<
    string,
    { saleId: string; itemId: string; qtyMilli: number; commissionPaisa: number; staffId: string | null }
  >();
  const purchaseLineById = new Map<
    string,
    { purchaseId: string; qtyMilli: number; unitCostPaisa: number }
  >();

  for (const sale of sales) {
    const voucher = voucherById.get(sale.voucherId);
    if (!voucher || voucher.type !== "SALES" || voucher.voucherNo !== sale.invoiceNo) {
      add("SALE_VOUCHER", `Sale is not linked to its SALES voucher: ${sale.invoiceNo}`, sale.id);
    }
    const lineTotal = sale.items.reduce((s, i) => s + i.lineTotalPaisa, 0);
    const lineDiscount = sale.items.reduce((s, i) => s + i.discountPaisa, 0);
    if (lineTotal !== sale.subtotalPaisa) {
      add("SALE_SUBTOTAL", `Sale line totals do not match subtotal: ${sale.invoiceNo}`, sale.id);
    }
    if (sale.totalPaisa !== sale.subtotalPaisa - lineDiscount - sale.discountPaisa + sale.vatPaisa) {
      add("SALE_TOTAL", `Sale total does not match its components: ${sale.invoiceNo}`, sale.id);
    }
    const paymentSum = sale.payments.reduce((s, p) => s + p.amountPaisa, 0);
    if (paymentSum !== sale.totalPaisa) {
      add("SALE_PAYMENTS", `Sale payments do not equal bill total: ${sale.invoiceNo}`, sale.id);
    }
    let cashTotal = 0;
    let creditTotal = 0;
    let walletTotal = 0;
    for (const payment of sale.payments) {
      if (!isInt(payment.amountPaisa) || payment.amountPaisa <= 0) {
        add("SALE_PAYMENT_AMOUNT", `Sale payment amount is invalid: ${sale.invoiceNo}`, payment.id);
      }
      if (payment.mode === "CASH") cashTotal += payment.amountPaisa;
      if (payment.mode === "CREDIT") creditTotal += payment.amountPaisa;
      if (payment.mode === "WALLET") walletTotal += payment.amountPaisa;
      if (!["CASH", "BANK", "CREDIT", "WALLET"].includes(payment.mode)) {
        add("SALE_PAYMENT_MODE", `Sale payment has an unknown mode: ${sale.invoiceNo}`, payment.id);
      }
    }
    if ((creditTotal > 0 || walletTotal > 0) && !sale.customerId) {
      add("SALE_CUSTOMER", `Credit or wallet sale has no customer: ${sale.invoiceNo}`, sale.id);
    }
    if (sale.customerId && !partyIds.CUSTOMER.has(sale.customerId)) {
      add("SALE_CUSTOMER", `Sale customer does not exist: ${sale.invoiceNo}`, sale.id);
    }
    if (voucher) {
      if (cashTotal > 0 && netDebit(sale.voucherId, CODES.CASH_TILL) !== cashTotal) {
        add("SALE_CASH", `Sale Cash in Till debit does not match cash payments: ${sale.invoiceNo}`, sale.id);
      }
      const expectedBankNet = new Map<string, number>();
      for (const payment of sale.payments) {
        if (payment.mode !== "BANK" || !payment.bankAccountId) continue;
        expectedBankNet.set(
          payment.bankAccountId,
          (expectedBankNet.get(payment.bankAccountId) ?? 0) + payment.amountPaisa - payment.feePaisa,
        );
      }
      for (const [bankAccountId, expectedNet] of expectedBankNet) {
        const code = bankLedgerCode(bankAccountId);
        if (!code) {
          add("SALE_BANK", `Sale bank payment has no usable bank account: ${sale.invoiceNo}`, sale.id);
        } else if (netDebit(sale.voucherId, code) !== expectedNet) {
          add("SALE_BANK", `Sale bank debit does not match bank payments: ${sale.invoiceNo}`, sale.id);
        }
      }
      if (creditTotal > 0) {
        const arDebit = sale.customerId
          ? netDebit(sale.voucherId, CODES.RECEIVABLE, { type: "CUSTOMER", id: sale.customerId })
          : 0;
        if (arDebit !== creditTotal) {
          add("SALE_AR", `Sale AR debit does not match credit payments: ${sale.invoiceNo}`, sale.id);
        }
      }
      if (walletTotal > 0) {
        const walletDebit = sale.customerId
          ? netDebit(sale.voucherId, CODES.CUSTOMER_ADVANCES, {
              type: "CUSTOMER",
              id: sale.customerId,
            })
          : 0;
        if (walletDebit !== walletTotal) {
          add("SALE_WALLET", `Sale wallet debit does not match wallet payments: ${sale.invoiceNo}`, sale.id);
        }
      }
    }
    let commissionTotal = 0;
    const saleCommissionByStaff = new Map<string, number>();
    for (const item of sale.items) {
      saleItemById.set(item.id, {
        saleId: sale.id,
        itemId: item.itemId,
        qtyMilli: item.qtyMilli,
        commissionPaisa: item.commissionPaisa,
        staffId: item.staffId,
      });
      if (item.commissionPaisa < 0) {
        add("SALE_COMMISSION", `Sale item commission is negative: ${sale.invoiceNo}`, item.id);
      }
      if (item.commissionPaisa > 0 && !item.staffId) {
        add("SALE_COMMISSION", `Sale item commission has no staff link: ${sale.invoiceNo}`, item.id);
      }
      if (item.staffId && !partyIds.STAFF.has(item.staffId)) {
        add("SALE_STAFF", `Sale item staff does not exist: ${sale.invoiceNo}`, item.id);
      }
      if (item.staffId && item.commissionRateBp > 0 && item.commissionPaisa < 0) {
        add("SALE_COMMISSION", `Sale item commission is invalid: ${sale.invoiceNo}`, item.id);
      }
      commissionTotal += item.commissionPaisa;
      if (item.staffId && item.commissionPaisa > 0) {
        saleCommissionByStaff.set(
          item.staffId,
          (saleCommissionByStaff.get(item.staffId) ?? 0) + item.commissionPaisa,
        );
      }
    }
    if (voucher) {
      const commissionCredit = netCredit(sale.voucherId, CODES.COMMISSION_PAYABLE);
      if (commissionCredit !== commissionTotal) {
        add(
          "SALE_COMMISSION_VOUCHER",
          `Sale commission does not match voucher 2150 credit: ${sale.invoiceNo}`,
          sale.id,
        );
      }
      for (const [staffId, amountPaisa] of saleCommissionByStaff) {
        if (
          netCredit(sale.voucherId, CODES.COMMISSION_PAYABLE, { type: "STAFF", id: staffId }) !==
          amountPaisa
        ) {
          add(
            "SALE_COMMISSION_VOUCHER",
            `Sale commission does not match the staff tag on voucher 2150: ${sale.invoiceNo}`,
            sale.id,
          );
        }
      }
    }
  }

  for (const purchase of purchases) {
    const voucher = voucherById.get(purchase.voucherId);
    if (!voucher || voucher.type !== "PURCHASE" || voucher.voucherNo !== purchase.purchaseNo) {
      add("PURCHASE_VOUCHER", `Purchase is not linked to its PURCHASE voucher: ${purchase.purchaseNo}`, purchase.id);
    }
    if (!partyIds.VENDOR.has(purchase.vendorId)) {
      add("PURCHASE_VENDOR", `Purchase vendor does not exist: ${purchase.purchaseNo}`, purchase.id);
    }
    const lineTotal = purchase.lines.reduce((s, l) => s + l.lineTotalPaisa, 0);
    if (lineTotal !== purchase.totalPaisa - purchase.vatPaisa) {
      add("PURCHASE_TOTAL", `Purchase lines do not match net total: ${purchase.purchaseNo}`, purchase.id);
    }
    for (const line of purchase.lines) {
      purchaseLineById.set(line.id, {
        purchaseId: purchase.id,
        qtyMilli: line.qtyMilli,
        unitCostPaisa: line.unitCostPaisa,
      });
    }
    if (purchase.paymentMode === "CREDIT") {
      const apCredit = netCredit(purchase.voucherId, CODES.PAYABLE, {
        type: "VENDOR",
        id: purchase.vendorId,
      });
      if (apCredit !== purchase.totalPaisa) {
        add("PURCHASE_AP", `Credit purchase AP credit does not equal total: ${purchase.purchaseNo}`, purchase.id);
      }
    } else {
      checkMoneySide({
        voucherId: purchase.voucherId,
        mode: purchase.paymentMode,
        bankAccountId: purchase.bankAccountId,
        amountPaisa: purchase.totalPaisa,
        incoming: false,
        label: `Purchase ${purchase.purchaseNo}`,
        ref: purchase.id,
        bankCode: "PURCHASE_BANK",
        glCode: "PURCHASE_PAYMENT",
        modeCode: "PURCHASE_MODE",
      });
    }
  }

  for (const receipt of dueReceipts) {
    const voucher = voucherById.get(receipt.voucherId);
    if (!voucher || voucher.type !== "RECEIPT" || voucher.voucherNo !== receipt.receiptNo) {
      add("RECEIPT_VOUCHER", `Due receipt is not linked to its RECEIPT voucher: ${receipt.receiptNo}`, receipt.id);
    }
    if (!partyIds.CUSTOMER.has(receipt.customerId)) {
      add("RECEIPT_CUSTOMER", `Due receipt customer does not exist: ${receipt.receiptNo}`, receipt.id);
    }
    const arCredit = netCredit(receipt.voucherId, CODES.RECEIVABLE, {
      type: "CUSTOMER",
      id: receipt.customerId,
    });
    if (arCredit !== receipt.amountPaisa) {
      add("RECEIPT_AR", `Due receipt AR credit does not equal amount: ${receipt.receiptNo}`, receipt.id);
    }
    checkMoneySide({
      voucherId: receipt.voucherId,
      mode: receipt.mode,
      bankAccountId: receipt.bankAccountId,
      amountPaisa: receipt.amountPaisa,
      incoming: true,
      label: `Due receipt ${receipt.receiptNo}`,
      ref: receipt.id,
      bankCode: "RECEIPT_BANK",
      glCode: "RECEIPT_PAYMENT",
      modeCode: "RECEIPT_MODE",
    });
  }

  for (const payment of vendorPayments) {
    const voucher = voucherById.get(payment.voucherId);
    if (!voucher || voucher.type !== "PAYMENT" || voucher.voucherNo !== payment.paymentNo) {
      add("VENDOR_PAYMENT_VOUCHER", `Vendor payment is not linked to its PAYMENT voucher: ${payment.paymentNo}`, payment.id);
    }
    if (!partyIds.VENDOR.has(payment.vendorId)) {
      add("VENDOR_PAYMENT_VENDOR", `Vendor payment vendor does not exist: ${payment.paymentNo}`, payment.id);
    }
    const apDebit = netDebit(payment.voucherId, CODES.PAYABLE, {
      type: "VENDOR",
      id: payment.vendorId,
    });
    if (apDebit !== payment.amountPaisa) {
      add("VENDOR_PAYMENT_AP", `Vendor payment AP debit does not equal amount: ${payment.paymentNo}`, payment.id);
    }
    checkMoneySide({
      voucherId: payment.voucherId,
      mode: payment.mode,
      bankAccountId: payment.bankAccountId,
      amountPaisa: payment.amountPaisa,
      incoming: false,
      label: `Vendor payment ${payment.paymentNo}`,
      ref: payment.id,
      bankCode: "VENDOR_PAYMENT_BANK",
      glCode: "VENDOR_PAYMENT_PAYMENT",
      modeCode: "VENDOR_PAYMENT_MODE",
    });
  }

  // ---------------------------------------------------------------------------
  // Sales and purchase returns
  // ---------------------------------------------------------------------------
  const returnedQtyBySaleItem = new Map<string, number>();
  const returnedCommissionBySaleItem = new Map<string, number>();
  for (const ret of salesReturns) {
    const voucher = voucherById.get(ret.voucherId);
    if (!voucher || voucher.type !== "SALES_RETURN" || voucher.voucherNo !== ret.returnNo) {
      add("SALES_RETURN_VOUCHER", `Sales return is not linked to its SALES_RETURN voucher: ${ret.returnNo}`, ret.id);
    }
    const sale = saleById.get(ret.saleId);
    if (!sale) {
      add("SALES_RETURN_SALE", `Sales return refers to a missing sale: ${ret.returnNo}`, ret.id);
    }
    if (ret.customerId && !partyIds.CUSTOMER.has(ret.customerId)) {
      add("SALES_RETURN_CUSTOMER", `Sales return customer does not exist: ${ret.returnNo}`, ret.id);
    }
    if (sale && ret.customerId !== sale.customerId) {
      add("SALES_RETURN_CUSTOMER", `Sales return customer does not match the sale customer: ${ret.returnNo}`, ret.id);
    }
    const sums = ret.lines.reduce(
      (acc, line) => ({
        gross: acc.gross + line.grossPaisa,
        discount: acc.discount + line.discountPaisa,
        vat: acc.vat + line.vatPaisa,
        net: acc.net + line.netPaisa,
        commission: acc.commission + line.commissionPaisa,
      }),
      { gross: 0, discount: 0, vat: 0, net: 0, commission: 0 },
    );
    if (sums.gross !== ret.subtotalPaisa || sums.discount !== ret.discountPaisa || sums.vat !== ret.vatPaisa) {
      add("SALES_RETURN_LINES", `Sales return lines do not match return totals: ${ret.returnNo}`, ret.id);
    }
    if (sums.net + sums.vat !== ret.totalPaisa) {
      add("SALES_RETURN_TOTAL", `Sales return net and VAT do not equal total: ${ret.returnNo}`, ret.id);
    }
    if (sums.commission < 0) {
      add("SALES_RETURN_COMMISSION", `Sales return commission is negative: ${ret.returnNo}`, ret.id);
    }
    const returnCommissionByStaff = new Map<string, number>();
    for (const line of ret.lines) {
      const saleItem = saleItemById.get(line.saleItemId);
      if (saleItem?.staffId && line.commissionPaisa > 0) {
        returnCommissionByStaff.set(
          saleItem.staffId,
          (returnCommissionByStaff.get(saleItem.staffId) ?? 0) + line.commissionPaisa,
        );
      }
    }
    if (voucher) {
      const commissionDebit = netDebit(ret.voucherId, CODES.COMMISSION_PAYABLE);
      if (commissionDebit !== sums.commission) {
        add(
          "SALES_RETURN_COMMISSION_VOUCHER",
          `Sales return commission does not match voucher 2150 debit: ${ret.returnNo}`,
          ret.id,
        );
      }
      for (const [staffId, amountPaisa] of returnCommissionByStaff) {
        if (
          netDebit(ret.voucherId, CODES.COMMISSION_PAYABLE, { type: "STAFF", id: staffId }) !==
          amountPaisa
        ) {
          add(
            "SALES_RETURN_COMMISSION_VOUCHER",
            `Sales return commission does not match the staff tag on voucher 2150: ${ret.returnNo}`,
            ret.id,
          );
        }
      }
      if (ret.refundMode === "DUE") {
        const arCredit = netCredit(ret.voucherId, CODES.RECEIVABLE, {
          type: "CUSTOMER",
          id: ret.customerId ?? "",
        });
        if (!ret.customerId || arCredit !== ret.totalPaisa) {
          add("SALES_RETURN_AR", `Due sales return AR credit does not equal total: ${ret.returnNo}`, ret.id);
        }
      } else if (ret.refundMode === "CASH") {
        if (netCredit(ret.voucherId, CODES.CASH_TILL) !== ret.totalPaisa) {
          add("SALES_RETURN_CASH", `Cash sales return does not credit Cash in Till: ${ret.returnNo}`, ret.id);
        }
      } else if (ret.refundMode === "BANK") {
        const bank = ret.bankAccountId ? bankById.get(ret.bankAccountId) : undefined;
        if (!bank || qrBankByAccountId.has(bank.accountId)) {
          add("SALES_RETURN_BANK", `Bank sales return has no usable bank account: ${ret.returnNo}`, ret.id);
        } else if (netCredit(ret.voucherId, accountById.get(bank.accountId)?.code ?? "") !== ret.totalPaisa) {
          add("SALES_RETURN_BANK", `Bank sales return does not credit the bank ledger: ${ret.returnNo}`, ret.id);
        }
      } else {
        add("SALES_RETURN_MODE", `Sales return has an unknown refund mode: ${ret.returnNo}`, ret.id);
      }
    }
    const active = voucher?.status !== "REVERSED";
    for (const line of ret.lines) {
      const saleItem = saleItemById.get(line.saleItemId);
      if (!saleItem || saleItem.saleId !== ret.saleId) {
        add("SALES_RETURN_ITEM", `Sales return line does not belong to the sale: ${ret.returnNo}`, line.id);
        continue;
      }
      if (line.itemId !== saleItem.itemId) {
        add("SALES_RETURN_ITEM", `Sales return line item has changed: ${ret.returnNo}`, line.id);
      }
      if (line.commissionPaisa > 0 && !saleItem.staffId) {
        add("SALES_RETURN_COMMISSION", `Sales return commission has no staff link: ${ret.returnNo}`, line.id);
      }
      if (line.grossPaisa - line.discountPaisa !== line.netPaisa) {
        add("SALES_RETURN_LINE", `Sales return line net amount is wrong: ${ret.returnNo}`, line.id);
      }
      if (active) {
        returnedQtyBySaleItem.set(
          line.saleItemId,
          (returnedQtyBySaleItem.get(line.saleItemId) ?? 0) + line.qtyMilli,
        );
        returnedCommissionBySaleItem.set(
          line.saleItemId,
          (returnedCommissionBySaleItem.get(line.saleItemId) ?? 0) + line.commissionPaisa,
        );
      }
    }
  }
  for (const [saleItemId, qty] of returnedQtyBySaleItem) {
    const saleItem = saleItemById.get(saleItemId);
    if (!saleItem) continue;
    if (qty > saleItem.qtyMilli) {
      add("SALES_RETURN_QTY", `Returned quantity exceeds sold quantity for a sale item`, saleItemId);
    }
    const commission = returnedCommissionBySaleItem.get(saleItemId) ?? 0;
    if (commission > saleItem.commissionPaisa) {
      add("SALES_RETURN_COMMISSION", `Returned commission exceeds sale commission for a sale item`, saleItemId);
    }
    if (qty === saleItem.qtyMilli && commission !== saleItem.commissionPaisa) {
      add(
        "SALES_RETURN_COMMISSION",
        `Fully returned sale item has not reversed all commission`,
        saleItemId,
      );
    }
  }

  const returnedPurchaseQty = new Map<string, number>();
  for (const ret of purchaseReturns) {
    const voucher = voucherById.get(ret.voucherId);
    if (!voucher || voucher.type !== "PURCHASE_RETURN" || voucher.voucherNo !== ret.returnNo) {
      add("PURCHASE_RETURN_VOUCHER", `Purchase return is not linked to its PURCHASE_RETURN voucher: ${ret.returnNo}`, ret.id);
    }
    if (!partyIds.VENDOR.has(ret.vendorId)) {
      add("PURCHASE_RETURN_VENDOR", `Purchase return vendor does not exist: ${ret.returnNo}`, ret.id);
    }
    const purchase = purchaseById.get(ret.purchaseId);
    if (purchase && ret.vendorId !== purchase.vendorId) {
      add("PURCHASE_RETURN_VENDOR", `Purchase return vendor does not match the purchase vendor: ${ret.returnNo}`, ret.id);
    }
    const lineTotal = ret.lines.reduce((s, l) => s + l.totalPaisa, 0);
    if (lineTotal !== ret.totalPaisa) {
      add("PURCHASE_RETURN_TOTAL", `Purchase return lines do not equal total: ${ret.returnNo}`, ret.id);
    }
    const apDebit = netDebit(ret.voucherId, CODES.PAYABLE, {
      type: "VENDOR",
      id: ret.vendorId,
    });
    if (apDebit !== ret.totalPaisa) {
      add("PURCHASE_RETURN_AP", `Purchase return AP debit does not equal total: ${ret.returnNo}`, ret.id);
    }
    const active = voucher?.status !== "REVERSED";
    for (const line of ret.lines) {
      const purchaseLine = purchaseLineById.get(line.purchaseLineId);
      if (!purchaseLine || purchaseLine.purchaseId !== ret.purchaseId) {
        add("PURCHASE_RETURN_ITEM", `Purchase return line does not belong to the purchase: ${ret.returnNo}`, line.id);
        continue;
      }
      if (line.netPaisa + line.vatPaisa !== line.totalPaisa) {
        add("PURCHASE_RETURN_LINE", `Purchase return line total is wrong: ${ret.returnNo}`, line.id);
      }
      if (active) {
        returnedPurchaseQty.set(
          line.purchaseLineId,
          (returnedPurchaseQty.get(line.purchaseLineId) ?? 0) + line.qtyMilli,
        );
      }
    }
  }
  for (const [lineId, qty] of returnedPurchaseQty) {
    const purchaseLine = purchaseLineById.get(lineId);
    if (purchaseLine && qty > purchaseLine.qtyMilli) {
      add("PURCHASE_RETURN_QTY", `Returned quantity exceeds purchased quantity`, lineId);
    }
  }

  // ---------------------------------------------------------------------------
  // Stock adjustments, stocktakes and stock ledger
  // ---------------------------------------------------------------------------
  for (const adjustment of stockAdjustments) {
    const voucher = voucherById.get(adjustment.voucherId);
    if (!voucher || voucher.type !== "STOCK_ADJUSTMENT" || voucher.voucherNo !== adjustment.adjustmentNo) {
      add("STOCK_ADJUSTMENT_VOUCHER", `Stock adjustment is not linked to its STOCK_ADJUSTMENT voucher: ${adjustment.adjustmentNo}`, adjustment.id);
    }
    if (voucher && voucher.totalPaisa !== adjustment.valuePaisa) {
      add("STOCK_ADJUSTMENT_AMOUNT", `Stock adjustment value does not match voucher: ${adjustment.adjustmentNo}`, adjustment.id);
    }
    if (!isInt(adjustment.valuePaisa) || adjustment.valuePaisa <= 0) {
      add("STOCK_ADJUSTMENT_AMOUNT", `Stock adjustment value is invalid: ${adjustment.adjustmentNo}`, adjustment.id);
    }
  }

  for (const stocktake of stocktakes) {
    const retailValue = stocktake.lines
      .filter((l) => l.kind === "RETAIL_PRODUCT")
      .reduce((s, l) => s + l.valuePaisa, 0);
    const consumableValue = stocktake.lines
      .filter((l) => l.kind !== "RETAIL_PRODUCT")
      .reduce((s, l) => s + l.valuePaisa, 0);
    const needsVoucher = retailValue !== 0 || consumableValue !== 0;
    const voucher = stocktake.voucherId ? voucherById.get(stocktake.voucherId) : undefined;
    if (needsVoucher && (!voucher || voucher.type !== "STOCK_ADJUSTMENT")) {
      add("STOCKTAKE_VOUCHER", `Stocktake with value difference has no STOCK_ADJUSTMENT voucher: ${stocktake.stocktakeNo}`, stocktake.id);
    }
    if (!needsVoucher && stocktake.voucherId) {
      add("STOCKTAKE_VOUCHER", `Stocktake with zero value difference has a voucher: ${stocktake.stocktakeNo}`, stocktake.id);
    }
    for (const line of stocktake.lines) {
      if (line.countedQtyMilli - line.systemQtyMilli !== line.diffQtyMilli) {
        add("STOCKTAKE_LINE", `Stocktake line difference is wrong: ${stocktake.stocktakeNo}`, line.id);
      }
    }
  }

  const itemById = new Map(items.map((i) => [i.id, i]));
  const movementTotals = new Map<string, { qty: number; value: number }>();
  for (const movement of stockMovements) {
    const totals = movementTotals.get(movement.itemId) ?? { qty: 0, value: 0 };
    totals.qty += movement.qtyMilli;
    totals.value += movement.valuePaisa;
    movementTotals.set(movement.itemId, totals);
    if (movement.voucherId && !voucherById.has(movement.voucherId)) {
      add("STOCK_MOVEMENT_VOUCHER", `Stock movement refers to a missing voucher`, movement.id);
    }
    if (movement.qtyMilli === 0) {
      add("STOCK_MOVEMENT_QTY", `Stock movement has zero quantity`, movement.id);
    }
    if ((movement.qtyMilli > 0 && movement.valuePaisa < 0) || (movement.qtyMilli < 0 && movement.valuePaisa > 0)) {
      add("STOCK_MOVEMENT_VALUE", `Stock movement value has the wrong sign`, movement.id);
    }
    const item = itemById.get(movement.itemId);
    if (item && item.kind === "SERVICE") {
      add("STOCK_MOVEMENT_ITEM", `Service item has a stock movement`, movement.id);
    }
  }
  let retailStockValue = 0;
  let consumableStockValue = 0;
  for (const item of items) {
    const totals = movementTotals.get(item.id) ?? { qty: 0, value: 0 };
    if (item.kind === "SERVICE") {
      if (item.stockQtyMilli !== 0 || item.stockValuePaisa !== 0) {
        add("ITEM_STOCK", `Service item carries stock value: ${item.name}`, item.id);
      }
      continue;
    }
    if (item.stockQtyMilli !== totals.qty) {
      add(
        "ITEM_STOCK_QTY",
        `Item stock quantity does not equal stock movements: ${item.name} (${item.stockQtyMilli} vs ${totals.qty})`,
        item.id,
      );
    }
    if (item.stockValuePaisa !== totals.value) {
      add(
        "ITEM_STOCK_VALUE",
        `Item stock value does not equal stock movements: ${item.name} (${item.stockValuePaisa} vs ${totals.value})`,
        item.id,
      );
    }
    if (item.kind === "RETAIL_PRODUCT") retailStockValue += item.stockValuePaisa;
    else if (item.kind === "SALON_CONSUMABLE") consumableStockValue += item.stockValuePaisa;
  }
  // Sum GL balances across all vouchers.
  const glBalance = (accountCode: string): number =>
    vouchers.reduce((sum, voucher) => sum + netDebit(voucher.id, accountCode), 0);
  if (glBalance(CODES.INVENTORY_RETAIL) !== retailStockValue) {
    add(
      "INVENTORY_GL",
      `Inventory retail GL ${glBalance(CODES.INVENTORY_RETAIL)} does not equal stock value ${retailStockValue}`,
    );
  }
  if (glBalance(CODES.INVENTORY_CONSUMABLES) !== consumableStockValue) {
    add(
      "INVENTORY_GL",
      `Inventory consumables GL ${glBalance(CODES.INVENTORY_CONSUMABLES)} does not equal stock value ${consumableStockValue}`,
    );
  }

  // ---------------------------------------------------------------------------
  // Customer receivables and vendor payables reconciliation
  // ---------------------------------------------------------------------------
  const addAmount = (map: Map<string, number>, key: string | null | undefined, delta: number) => {
    if (!key || delta === 0) return;
    map.set(key, (map.get(key) ?? 0) + delta);
  };
  const isActiveDocument = (voucherId: string): boolean =>
    voucherById.get(voucherId)?.status !== "REVERSED";
  // Opening, journal, expense (PAYMENT), credit note and debit note vouchers have no
  // separate document table. Their tagged AR/AP lines are the source amount. Other
  // voucher types need a matching document above, so an orphan SALES, RECEIPT or
  // return voucher is flagged to the party ledger instead of hiding in the source.
  const OTHER_SOURCE_VOUCHER_TYPES = new Set([
    "OPENING",
    "JOURNAL",
    "PAYMENT",
    "CREDIT_NOTE",
    "DEBIT_NOTE",
  ]);

  const customerDocBalance = new Map<string, number>();
  const vendorDocBalance = new Map<string, number>();
  const customerVoucherIds = new Set<string>();
  const vendorVoucherIds = new Set<string>();
  for (const sale of sales) {
    customerVoucherIds.add(sale.voucherId);
    if (!isActiveDocument(sale.voucherId)) continue;
    const creditTotal = sale.payments
      .filter((payment) => payment.mode === "CREDIT")
      .reduce((sum, payment) => sum + payment.amountPaisa, 0);
    addAmount(customerDocBalance, sale.customerId, creditTotal);
  }
  for (const receipt of dueReceipts) {
    customerVoucherIds.add(receipt.voucherId);
    if (!isActiveDocument(receipt.voucherId)) continue;
    addAmount(customerDocBalance, receipt.customerId, -receipt.amountPaisa);
  }
  for (const ret of salesReturns) {
    customerVoucherIds.add(ret.voucherId);
    if (!isActiveDocument(ret.voucherId) || ret.refundMode !== "DUE") continue;
    const sale = saleById.get(ret.saleId);
    const customerId = sale ? sale.customerId : ret.customerId;
    addAmount(customerDocBalance, customerId, -ret.totalPaisa);
  }
  for (const purchase of purchases) {
    vendorVoucherIds.add(purchase.voucherId);
    if (!isActiveDocument(purchase.voucherId)) continue;
    if (purchase.paymentMode === "CREDIT") {
      addAmount(vendorDocBalance, purchase.vendorId, purchase.totalPaisa);
    }
  }
  for (const ret of purchaseReturns) {
    vendorVoucherIds.add(ret.voucherId);
    if (!isActiveDocument(ret.voucherId)) continue;
    const purchase = purchaseById.get(ret.purchaseId);
    const vendorId = purchase ? purchase.vendorId : ret.vendorId;
    addAmount(vendorDocBalance, vendorId, -ret.totalPaisa);
  }
  for (const payment of vendorPayments) {
    vendorVoucherIds.add(payment.voucherId);
    if (!isActiveDocument(payment.voucherId)) continue;
    addAmount(vendorDocBalance, payment.vendorId, -payment.amountPaisa);
  }

  const customerLedger = new Map<string, number>();
  const vendorLedger = new Map<string, number>();
  let arControl = 0;
  let apControl = 0;
  for (const voucher of vouchers) {
    const isActiveOther =
      voucher.status !== "REVERSED" && OTHER_SOURCE_VOUCHER_TYPES.has(voucher.type);
    for (const line of voucher.lines) {
      const account = accountById.get(line.accountId);
      if (!account) continue;
      if (account.code === CODES.RECEIVABLE) {
        arControl += line.debitPaisa - line.creditPaisa;
        if (line.partyType === "CUSTOMER" && line.partyId) {
          addAmount(customerLedger, line.partyId, line.debitPaisa - line.creditPaisa);
        }
        if (isActiveOther && !customerVoucherIds.has(voucher.id) && line.partyType === "CUSTOMER") {
          addAmount(customerDocBalance, line.partyId, line.debitPaisa - line.creditPaisa);
        }
      } else if (account.code === CODES.PAYABLE) {
        apControl += line.creditPaisa - line.debitPaisa;
        if (line.partyType === "VENDOR" && line.partyId) {
          addAmount(vendorLedger, line.partyId, line.creditPaisa - line.debitPaisa);
        }
        if (isActiveOther && !vendorVoucherIds.has(voucher.id) && line.partyType === "VENDOR") {
          addAmount(vendorDocBalance, line.partyId, line.creditPaisa - line.debitPaisa);
        }
      }
    }
  }

  const customerById = new Map(customers.map((customer) => [customer.id, customer]));
  const vendorById = new Map(vendors.map((vendor) => [vendor.id, vendor]));
  const customerReconIds = new Set([
    ...customers.map((customer) => customer.id),
    ...customerDocBalance.keys(),
    ...customerLedger.keys(),
  ]);
  for (const customerId of customerReconIds) {
    const documentBalance = customerDocBalance.get(customerId) ?? 0;
    const ledgerBalance = customerLedger.get(customerId) ?? 0;
    if (documentBalance !== ledgerBalance) {
      const name = customerById.get(customerId)?.name ?? `Unknown customer (${customerId})`;
      add(
        "CUSTOMER_RECEIVABLE_RECON",
        `Customer receivable source documents ${documentBalance} do not equal party ledger ${ledgerBalance}: ${name}`,
        customerId,
      );
    }
  }
  const knownCustomerLedgerTotal = customers.reduce(
    (sum, customer) => sum + (customerLedger.get(customer.id) ?? 0),
    0,
  );
  if (arControl !== knownCustomerLedgerTotal) {
    add(
      "CUSTOMER_RECEIVABLE_CONTROL",
      `Accounts Receivable control 1100 ${arControl} does not equal customer party ledgers ${knownCustomerLedgerTotal}`,
      accountIdByCode.get(CODES.RECEIVABLE),
    );
  }

  const vendorReconIds = new Set([
    ...vendors.map((vendor) => vendor.id),
    ...vendorDocBalance.keys(),
    ...vendorLedger.keys(),
  ]);
  for (const vendorId of vendorReconIds) {
    const documentBalance = vendorDocBalance.get(vendorId) ?? 0;
    const ledgerBalance = vendorLedger.get(vendorId) ?? 0;
    if (documentBalance !== ledgerBalance) {
      const name = vendorById.get(vendorId)?.name ?? `Unknown vendor (${vendorId})`;
      add(
        "VENDOR_PAYABLE_RECON",
        `Vendor payable source documents ${documentBalance} do not equal party ledger ${ledgerBalance}: ${name}`,
        vendorId,
      );
    }
  }
  const knownVendorLedgerTotal = vendors.reduce(
    (sum, vendor) => sum + (vendorLedger.get(vendor.id) ?? 0),
    0,
  );
  if (apControl !== knownVendorLedgerTotal) {
    add(
      "VENDOR_PAYABLE_CONTROL",
      `Accounts Payable control 2000 ${apControl} does not equal vendor party ledgers ${knownVendorLedgerTotal}`,
      accountIdByCode.get(CODES.PAYABLE),
    );
  }

  const batchById = new Map(batches.map((b) => [b.id, b]));
  const stockMovementById = new Map(stockMovements.map((m) => [m.id, m]));
  for (const batch of batches) {
    if (batch.remainingQtyMilli < 0 || batch.remainingQtyMilli > batch.qtyMilli) {
      add(
        "BATCH_QTY",
        `Batch remaining quantity is out of range: ${batch.batchNo || batch.id}`,
        batch.id,
      );
    }
  }
  for (const movement of stockBatchMovements) {
    const stockMovement = stockMovementById.get(movement.stockMovementId);
    const batch = batchById.get(movement.batchId);
    if (!stockMovement || !batch || stockMovement.itemId !== batch.itemId) {
      add("BATCH_MOVEMENT", `Batch movement does not match its stock movement and batch`, movement.stockMovementId);
    }
  }
  const batchRemainingByItem = new Map<string, number>();
  for (const batch of batches) {
    batchRemainingByItem.set(
      batch.itemId,
      (batchRemainingByItem.get(batch.itemId) ?? 0) + batch.remainingQtyMilli,
    );
  }
  for (const [itemId, remaining] of batchRemainingByItem) {
    const item = itemById.get(itemId);
    if (item && remaining > item.stockQtyMilli) {
      add("BATCH_STOCK", `Batch quantities exceed item stock on hand: ${item.name}`, item.id);
    }
  }

  // ---------------------------------------------------------------------------
  // Customers, wallet and staff sub-ledgers
  // ---------------------------------------------------------------------------
  const walletRunning = new Map<string, number>();
  for (const tx of walletTransactions) {
    const signed =
      tx.type === "TOPUP" || tx.type === "REFUND"
        ? tx.amountPaisa
        : tx.type === "REDEEM" || tx.type === "TOPUP_REVERSAL"
          ? -tx.amountPaisa
          : 0;
    if (signed === 0 || !isInt(tx.amountPaisa) || tx.amountPaisa <= 0) {
      add("WALLET_TX_TYPE", `Wallet transaction has an invalid type or amount`, tx.id);
    }
    const next = (walletRunning.get(tx.customerId) ?? 0) + signed;
    walletRunning.set(tx.customerId, next);
    if (tx.balanceAfterPaisa !== next) {
      add(
        "WALLET_BALANCE",
        `Wallet running balance does not match transaction history for customer ${tx.customerId}`,
        tx.id,
      );
    }
    if (next < 0) {
      add("WALLET_NEGATIVE", `Wallet balance went negative for customer ${tx.customerId}`, tx.id);
    }
    if (tx.voucherId) {
      const voucher = voucherById.get(tx.voucherId);
      if (!voucher) {
        add("WALLET_VOUCHER", `Wallet transaction refers to a missing voucher`, tx.id);
      } else {
        const glChange = netCredit(tx.voucherId, CODES.CUSTOMER_ADVANCES, {
          type: "CUSTOMER",
          id: tx.customerId,
        });
        if (glChange !== signed) {
          add("WALLET_GL", `Wallet transaction amount does not match account 2100 movement`, tx.id);
        }
        if (tx.type === "TOPUP" || tx.type === "TOPUP_REVERSAL") {
          checkMoneySide({
            voucherId: tx.voucherId,
            mode: tx.mode ?? "",
            bankAccountId: tx.bankAccountId,
            amountPaisa: tx.amountPaisa,
            incoming: tx.type === "TOPUP",
            label: `Wallet ${tx.type === "TOPUP" ? "top-up" : "top-up reversal"}`,
            ref: tx.id,
            bankCode: "WALLET_BANK",
            glCode: "WALLET_FUNDING",
            modeCode: "WALLET_MODE",
          });
        }
      }
    } else {
      add("WALLET_VOUCHER", `Wallet transaction has no voucher link`, tx.id);
    }
  }
  const walletBalanceByCustomer = new Map(customerWallets.map((w) => [w.customerId, w.balancePaisa]));
  const walletGlByCustomer = new Map<string, number>();
  for (const voucher of vouchers) {
    for (const line of voucher.lines) {
      const account = accountById.get(line.accountId);
      if (
        account?.code === CODES.CUSTOMER_ADVANCES &&
        line.partyType === "CUSTOMER" &&
        line.partyId
      ) {
        walletGlByCustomer.set(
          line.partyId,
          (walletGlByCustomer.get(line.partyId) ?? 0) + line.creditPaisa - line.debitPaisa,
        );
      }
    }
  }
  for (const customer of customers) {
    const walletBalance = walletBalanceByCustomer.get(customer.id) ?? 0;
    const historyBalance = walletRunning.get(customer.id) ?? 0;
    const glBalanceCustomer = walletGlByCustomer.get(customer.id) ?? 0;
    if (walletBalance !== historyBalance) {
      add("WALLET_CUSTOMER", `Wallet balance does not match its transaction history: ${customer.name}`, customer.id);
    }
    if (glBalanceCustomer !== walletBalance) {
      add(
        "WALLET_SUBLEDGER",
        `Account 2100 balance ${glBalanceCustomer} does not match wallet balance ${walletBalance}: ${customer.name}`,
        customer.id,
      );
    }
  }

  for (const advance of staffAdvances) {
    const voucher = voucherById.get(advance.voucherId);
    if (!voucher || voucher.type !== "PAYMENT" || voucher.voucherNo !== advance.advanceNo) {
      add("STAFF_ADVANCE_VOUCHER", `Staff advance is not linked to its PAYMENT voucher: ${advance.advanceNo}`, advance.id);
    }
    const debit = netDebit(advance.voucherId, CODES.STAFF_ADVANCES, {
      type: "STAFF",
      id: advance.staffId,
    });
    if (debit !== advance.amountPaisa) {
      add("STAFF_ADVANCE_GL", `Staff advance does not match 1300 staff debit: ${advance.advanceNo}`, advance.id);
    }
    checkMoneySide({
      voucherId: advance.voucherId,
      mode: advance.mode,
      bankAccountId: advance.bankAccountId,
      amountPaisa: advance.amountPaisa,
      incoming: false,
      label: `Staff advance ${advance.advanceNo}`,
      ref: advance.id,
      bankCode: "STAFF_ADVANCE_BANK",
      glCode: "STAFF_ADVANCE_PAYMENT",
      modeCode: "STAFF_ADVANCE_MODE",
    });
  }
  for (const repayment of staffAdvanceRepayments) {
    const voucher = voucherById.get(repayment.voucherId);
    if (!voucher || voucher.type !== "RECEIPT" || voucher.voucherNo !== repayment.receiptNo) {
      add("STAFF_REPAY_VOUCHER", `Staff advance repayment is not linked to its RECEIPT voucher: ${repayment.receiptNo}`, repayment.id);
    }
    const credit = netCredit(repayment.voucherId, CODES.STAFF_ADVANCES, {
      type: "STAFF",
      id: repayment.staffId,
    });
    if (credit !== repayment.amountPaisa) {
      add("STAFF_REPAY_GL", `Staff advance repayment does not match 1300 staff credit: ${repayment.receiptNo}`, repayment.id);
    }
    checkMoneySide({
      voucherId: repayment.voucherId,
      mode: repayment.mode,
      bankAccountId: repayment.bankAccountId,
      amountPaisa: repayment.amountPaisa,
      incoming: true,
      label: `Staff advance repayment ${repayment.receiptNo}`,
      ref: repayment.id,
      bankCode: "STAFF_REPAY_BANK",
      glCode: "STAFF_REPAY_PAYMENT",
      modeCode: "STAFF_REPAY_MODE",
    });
  }
  for (const payment of staffPayments) {
    const voucher = voucherById.get(payment.voucherId);
    if (!voucher || voucher.type !== "PAYMENT" || voucher.voucherNo !== payment.paymentNo) {
      add("STAFF_PAYMENT_VOUCHER", `Staff payment is not linked to its PAYMENT voucher: ${payment.paymentNo}`, payment.id);
    }
    const staffTag = { type: "STAFF" as const, id: payment.staffId };
    const salaryDebit = netDebit(payment.voucherId, CODES.SALARY_PAYABLE, staffTag);
    const commissionDebit = netDebit(payment.voucherId, CODES.COMMISSION_PAYABLE, staffTag);
    if (salaryDebit !== payment.salaryPaisa || commissionDebit !== payment.commissionPaisa) {
      add("STAFF_PAYMENT_GL", `Staff payment does not match staff payable debits: ${payment.paymentNo}`, payment.id);
    }
    if (payment.amountPaisa !== payment.salaryPaisa + payment.commissionPaisa) {
      add("STAFF_PAYMENT_TOTAL", `Staff payment total is wrong: ${payment.paymentNo}`, payment.id);
    }
    checkMoneySide({
      voucherId: payment.voucherId,
      mode: payment.mode,
      bankAccountId: payment.bankAccountId,
      amountPaisa: payment.amountPaisa,
      incoming: false,
      label: `Staff payment ${payment.paymentNo}`,
      ref: payment.id,
      bankCode: "STAFF_PAYMENT_BANK",
      glCode: "STAFF_PAYMENT_PAYMENT",
      modeCode: "STAFF_PAYMENT_MODE",
    });
  }
  for (const run of payrollRuns) {
    const voucher = voucherById.get(run.voucherId);
    if (!voucher || voucher.type !== "JOURNAL") {
      add("PAYROLL_VOUCHER", `Payroll run is not linked to its JOURNAL voucher: ${run.payrollNo}`, run.id);
    }
    const totals = run.lines.reduce(
      (acc, line) => ({
        basic: acc.basic + line.basicSalaryPaisa,
        allowance: acc.allowance + line.allowancePaisa,
        recovery: acc.recovery + line.advanceRecoveryPaisa,
        tds: acc.tds + line.tdsPaisa,
        net: acc.net + line.netSalaryPaisa,
      }),
      { basic: 0, allowance: 0, recovery: 0, tds: 0, net: 0 },
    );
    if (
      totals.basic !== run.basicTotalPaisa ||
      totals.allowance !== run.allowanceTotalPaisa ||
      totals.recovery !== run.advanceRecoveryTotalPaisa ||
      totals.tds !== run.tdsTotalPaisa ||
      totals.net !== run.netTotalPaisa
    ) {
      add("PAYROLL_TOTAL", `Payroll run totals do not match its lines: ${run.payrollNo}`, run.id);
    }
    for (const line of run.lines) {
      if (
        line.netSalaryPaisa !==
        line.basicSalaryPaisa + line.allowancePaisa - line.advanceRecoveryPaisa - line.tdsPaisa
      ) {
        add("PAYROLL_LINE", `Payroll line net salary is wrong: ${run.payrollNo} / ${line.staffName}`, line.id);
      }
      const staffTag = { type: "STAFF" as const, id: line.staffId };
      const salaryCredit = netCredit(run.voucherId, CODES.SALARY_PAYABLE, staffTag);
      const advanceCredit = netCredit(run.voucherId, CODES.STAFF_ADVANCES, staffTag);
      if (salaryCredit !== line.netSalaryPaisa || advanceCredit !== line.advanceRecoveryPaisa) {
        add("PAYROLL_GL", `Payroll run does not match staff payable lines: ${run.payrollNo} / ${line.staffName}`, line.id);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Academy fees
  // ---------------------------------------------------------------------------
  for (const enrollment of enrollments) {
    const voucher = voucherById.get(enrollment.voucherId);
    if (!voucher || voucher.type !== "JOURNAL" || voucher.voucherNo !== enrollment.invoiceNo) {
      add("ENROLLMENT_VOUCHER", `Enrollment is not linked to its JOURNAL voucher: ${enrollment.invoiceNo}`, enrollment.id);
    }
    if (enrollment.netPayablePaisa !== enrollment.grossFeePaisa - enrollment.discountPaisa) {
      add("ENROLLMENT_TOTAL", `Enrollment net payable is wrong: ${enrollment.invoiceNo}`, enrollment.id);
    }
    const debit = netDebit(enrollment.voucherId, CODES.STUDENT_RECEIVABLE, {
      type: "STUDENT",
      id: enrollment.studentId,
    });
    if (debit !== enrollment.netPayablePaisa) {
      add("ENROLLMENT_GL", `Enrollment does not match 1150 student debit: ${enrollment.invoiceNo}`, enrollment.id);
    }
  }
  for (const receipt of feeReceipts) {
    const voucher = voucherById.get(receipt.voucherId);
    if (!voucher || voucher.type !== "RECEIPT" || voucher.voucherNo !== receipt.receiptNo) {
      add("FEE_RECEIPT_VOUCHER", `Fee receipt is not linked to its RECEIPT voucher: ${receipt.receiptNo}`, receipt.id);
    }
    const code = receipt.kind === "ADVANCE" ? CODES.STUDENT_ADVANCES : CODES.STUDENT_RECEIVABLE;
    const credit = netCredit(receipt.voucherId, code, {
      type: "STUDENT",
      id: receipt.studentId,
    });
    if (credit !== receipt.amountPaisa) {
      add("FEE_RECEIPT_GL", `Fee receipt does not match its student ledger credit: ${receipt.receiptNo}`, receipt.id);
    }
    checkMoneySide({
      voucherId: receipt.voucherId,
      mode: receipt.mode,
      bankAccountId: receipt.bankAccountId,
      amountPaisa: receipt.amountPaisa,
      incoming: true,
      label: `Fee receipt ${receipt.receiptNo}`,
      ref: receipt.id,
      bankCode: "FEE_RECEIPT_BANK",
      glCode: "FEE_RECEIPT_PAYMENT",
      modeCode: "FEE_RECEIPT_MODE",
    });
  }
  for (const adjustment of feeAdjustments) {
    const voucher = voucherById.get(adjustment.voucherId);
    if (!voucher) {
      add("FEE_ADJUSTMENT_VOUCHER", `Fee adjustment is not linked to a voucher: ${adjustment.adjustmentNo}`, adjustment.id);
      continue;
    }
    const student = { type: "STUDENT" as const, id: adjustment.studentId };
    if (adjustment.kind === "WAIVER") {
      if (netCredit(adjustment.voucherId, CODES.STUDENT_RECEIVABLE, student) !== adjustment.amountPaisa) {
        add("FEE_WAIVER_GL", `Fee waiver does not credit 1150 student receivable: ${adjustment.adjustmentNo}`, adjustment.id);
      }
    } else if (adjustment.kind === "ADVANCE_APPLY") {
      if (
        netDebit(adjustment.voucherId, CODES.STUDENT_ADVANCES, student) !== adjustment.amountPaisa ||
        netCredit(adjustment.voucherId, CODES.STUDENT_RECEIVABLE, student) !== adjustment.amountPaisa
      ) {
        add("FEE_ADVANCE_GL", `Fee advance apply does not match student ledgers: ${adjustment.adjustmentNo}`, adjustment.id);
      }
    } else if (adjustment.kind === "REFUND") {
      if (
        voucher.type !== "CREDIT_NOTE" ||
        netDebit(adjustment.voucherId, CODES.TRAINING_INCOME) !== adjustment.amountPaisa
      ) {
        add("FEE_REFUND_GL", `Fee refund does not match its CREDIT_NOTE voucher: ${adjustment.adjustmentNo}`, adjustment.id);
      }
      checkMoneySide({
        voucherId: adjustment.voucherId,
        mode: adjustment.mode ?? "",
        bankAccountId: adjustment.bankAccountId,
        amountPaisa: adjustment.amountPaisa,
        incoming: false,
        label: `Fee refund ${adjustment.adjustmentNo}`,
        ref: adjustment.id,
        bankCode: "FEE_REFUND_BANK",
        glCode: "FEE_REFUND_PAYMENT",
        modeCode: "FEE_REFUND_MODE",
      });
    } else {
      add("FEE_ADJUSTMENT_KIND", `Fee adjustment has an unknown kind: ${adjustment.adjustmentNo}`, adjustment.id);
    }
  }

  // ---------------------------------------------------------------------------
  // QR settlement clearing and bank usage
  // ---------------------------------------------------------------------------
  const pendingQrNet = new Map<string, number>();
  const linkedGrossBySettlement = new Map<string, number>();
  const linkedPostedFeeBySettlement = new Map<string, number>();
  const allowedQrVoucherIds = new Set<string>();

  for (const sale of sales) {
    for (const payment of sale.payments) {
      if (payment.mode !== "BANK" || !payment.bankAccountId) continue;
      const bank = bankById.get(payment.bankAccountId);
      if (!bank || bank.type !== "QR_SETTLEMENT") continue;
      allowedQrVoucherIds.add(sale.voucherId);
      if (payment.settlementId) {
        linkedGrossBySettlement.set(
          payment.settlementId,
          (linkedGrossBySettlement.get(payment.settlementId) ?? 0) + payment.amountPaisa,
        );
        linkedPostedFeeBySettlement.set(
          payment.settlementId,
          (linkedPostedFeeBySettlement.get(payment.settlementId) ?? 0) + payment.feePaisa,
        );
      } else if (voucherById.get(sale.voucherId)?.status !== "REVERSED") {
        const net = payment.amountPaisa - payment.feePaisa;
        pendingQrNet.set(bank.id, (pendingQrNet.get(bank.id) ?? 0) + net);
      }
    }
  }
  for (const receipt of dueReceipts) {
    if (receipt.mode !== "BANK" || !receipt.bankAccountId) continue;
    const bank = bankById.get(receipt.bankAccountId);
    if (!bank || bank.type !== "QR_SETTLEMENT") continue;
    allowedQrVoucherIds.add(receipt.voucherId);
    if (receipt.settlementId) {
      linkedGrossBySettlement.set(
        receipt.settlementId,
        (linkedGrossBySettlement.get(receipt.settlementId) ?? 0) + receipt.amountPaisa,
      );
    } else if (voucherById.get(receipt.voucherId)?.status !== "REVERSED") {
      pendingQrNet.set(bank.id, (pendingQrNet.get(bank.id) ?? 0) + receipt.amountPaisa);
    }
  }
  for (const settlement of settlements) {
    if (settlement.voucherId) allowedQrVoucherIds.add(settlement.voucherId);
    const source = bankById.get(settlement.sourceBankAccountId);
    const destination = bankById.get(settlement.bankAccountId);
    if (!source || source.type !== "QR_SETTLEMENT") {
      add("SETTLEMENT_SOURCE", `Settlement source is not a QR settlement account: ${settlement.settlementNo}`, settlement.id);
    }
    if (!destination || destination.type === "QR_SETTLEMENT") {
      add("SETTLEMENT_DEST", `Settlement destination is not a regular bank account: ${settlement.settlementNo}`, settlement.id);
    }
    if (!settlement.voucherId) {
      add("SETTLEMENT_VOUCHER", `Settlement has no journal voucher: ${settlement.settlementNo}`, settlement.id);
    } else {
      const voucher = voucherById.get(settlement.voucherId);
      if (!voucher || voucher.type !== "JOURNAL") {
        add("SETTLEMENT_VOUCHER", `Settlement is not linked to its JOURNAL voucher: ${settlement.settlementNo}`, settlement.id);
      }
    }
    const linkedGross = linkedGrossBySettlement.get(settlement.id) ?? 0;
    const postedFee = linkedPostedFeeBySettlement.get(settlement.id) ?? 0;
    if (linkedGross !== settlement.grossPaisa) {
      add("SETTLEMENT_GROSS", `Settlement gross does not equal linked collections: ${settlement.settlementNo}`, settlement.id);
    }
    if (settlement.netPaisa !== settlement.grossPaisa - settlement.feePaisa) {
      add("SETTLEMENT_NET", `Settlement net is wrong: ${settlement.settlementNo}`, settlement.id);
    }
    if (settlement.feePaisa < postedFee) {
      add("SETTLEMENT_FEE", `Settlement fee is below fee posted at sale: ${settlement.settlementNo}`, settlement.id);
    }
    if (source && settlement.voucherId) {
      const sourceCode = accountById.get(source.accountId)?.code ?? "";
      const cleared = netCredit(settlement.voucherId, sourceCode);
      if (cleared !== settlement.grossPaisa - postedFee) {
        add("SETTLEMENT_CLEARING", `Settlement voucher does not clear the QR clearing account: ${settlement.settlementNo}`, settlement.id);
      }
    }
    if (destination && settlement.voucherId) {
      const destinationCode = accountById.get(destination.accountId)?.code ?? "";
      const received = netDebit(settlement.voucherId, destinationCode);
      if (received !== settlement.netPaisa) {
        add("SETTLEMENT_BANK", `Settlement voucher does not debit the destination bank: ${settlement.settlementNo}`, settlement.id);
      }
    }
  }
  for (const payment of sales.flatMap((s) => s.payments)) {
    if (!payment.settlementId) continue;
    const settlement = settlements.find((s) => s.id === payment.settlementId);
    const bank = payment.bankAccountId ? bankById.get(payment.bankAccountId) : undefined;
    const sale = sales.find((s) => s.id === payment.saleId);
    if (
      !settlement ||
      !bank ||
      bank.id !== settlement.sourceBankAccountId ||
      (sale && settlement.provider !== payment.provider && payment.provider)
    ) {
      add("QR_PAYMENT_SETTLEMENT", `QR sale payment is linked to a mismatched settlement`, payment.id);
    }
  }
  for (const receipt of dueReceipts) {
    if (!receipt.settlementId) continue;
    const settlement = settlements.find((s) => s.id === receipt.settlementId);
    const bank = receipt.bankAccountId ? bankById.get(receipt.bankAccountId) : undefined;
    if (!settlement || !bank || bank.id !== settlement.sourceBankAccountId) {
      add("QR_RECEIPT_SETTLEMENT", `QR due receipt is linked to a mismatched settlement: ${receipt.receiptNo}`, receipt.id);
    }
  }
  for (const bank of bankAccounts) {
    if (bank.type !== "QR_SETTLEMENT") continue;
    let glBalanceQr = 0;
    for (const voucher of vouchers) {
      for (const line of voucher.lines) {
        if (line.accountId === bank.accountId) {
          glBalanceQr += line.debitPaisa - line.creditPaisa;
        }
      }
    }
    const pending = pendingQrNet.get(bank.id) ?? 0;
    if (glBalanceQr !== pending) {
      add(
        "QR_CLEARING_GL",
        `QR account ${bank.name} ledger ${glBalanceQr} does not equal unsettled collections ${pending}`,
        bank.id,
      );
    }
  }
  // Any voucher posting to a QR clearing ledger must be a sale, due receipt, settlement or reversal.
  for (const voucher of vouchers) {
    const touchesQr = voucher.lines.some((line) => qrBankByAccountId.has(line.accountId));
    if (!touchesQr) continue;
    if (allowedQrVoucherIds.has(voucher.id)) continue;
    if (voucher.type === "REVERSAL") {
      const originId = originByReversalId.get(voucher.id);
      if (originId && allowedQrVoucherIds.has(originId)) continue;
    }
    add("QR_ACCOUNT_USE", `Voucher posts directly to a QR settlement account: ${voucher.voucherNo}`, voucher.id);
  }
  // Direct QR settlement bank use is rejected in other flows; flag any old misuse.
  for (const purchase of purchases) {
    if (purchase.bankAccountId && qrBankByAccountId.has(bankById.get(purchase.bankAccountId)?.accountId ?? "")) {
      add("QR_BANK_USE", `Purchase uses a QR settlement account: ${purchase.purchaseNo}`, purchase.id);
    }
  }
  for (const payment of vendorPayments) {
    if (payment.bankAccountId && qrBankByAccountId.has(bankById.get(payment.bankAccountId)?.accountId ?? "")) {
      add("QR_BANK_USE", `Vendor payment uses a QR settlement account: ${payment.paymentNo}`, payment.id);
    }
  }
  for (const payment of staffPayments) {
    if (payment.bankAccountId && qrBankByAccountId.has(bankById.get(payment.bankAccountId)?.accountId ?? "")) {
      add("QR_BANK_USE", `Staff payment uses a QR settlement account: ${payment.paymentNo}`, payment.id);
    }
  }
  for (const advance of staffAdvances) {
    if (advance.bankAccountId && qrBankByAccountId.has(bankById.get(advance.bankAccountId)?.accountId ?? "")) {
      add("QR_BANK_USE", `Staff advance uses a QR settlement account: ${advance.advanceNo}`, advance.id);
    }
  }
  for (const repayment of staffAdvanceRepayments) {
    if (repayment.bankAccountId && qrBankByAccountId.has(bankById.get(repayment.bankAccountId)?.accountId ?? "")) {
      add("QR_BANK_USE", `Staff advance repayment uses a QR settlement account: ${repayment.receiptNo}`, repayment.id);
    }
  }
  for (const receipt of feeReceipts) {
    if (receipt.bankAccountId && qrBankByAccountId.has(bankById.get(receipt.bankAccountId)?.accountId ?? "")) {
      add("QR_BANK_USE", `Fee receipt uses a QR settlement account: ${receipt.receiptNo}`, receipt.id);
    }
  }
  for (const adjustment of feeAdjustments) {
    if (adjustment.bankAccountId && qrBankByAccountId.has(bankById.get(adjustment.bankAccountId)?.accountId ?? "")) {
      add("QR_BANK_USE", `Fee adjustment uses a QR settlement account: ${adjustment.adjustmentNo}`, adjustment.id);
    }
  }
  for (const ret of salesReturns) {
    if (ret.bankAccountId && qrBankByAccountId.has(bankById.get(ret.bankAccountId)?.accountId ?? "")) {
      add("QR_BANK_USE", `Sales return uses a QR settlement account: ${ret.returnNo}`, ret.id);
    }
  }
  for (const tx of walletTransactions) {
    if (tx.bankAccountId && qrBankByAccountId.has(bankById.get(tx.bankAccountId)?.accountId ?? "")) {
      add("QR_BANK_USE", `Wallet transaction uses a QR settlement account`, tx.id);
    }
  }
  for (const session of tillSessions) {
    if (
      (session.openingAccountId && qrBankByAccountId.has(session.openingAccountId)) ||
      (session.closingAccountId && qrBankByAccountId.has(session.closingAccountId))
    ) {
      add("QR_BANK_USE", `Till session uses a QR settlement account: ${session.sessionNo}`, session.id);
    }
    for (const movement of session.movements) {
      if (qrBankByAccountId.has(movement.accountId)) {
        add("QR_BANK_USE", `Till movement uses a QR settlement account: ${session.sessionNo}`, movement.id);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Till cash and drawer movements
  // ---------------------------------------------------------------------------
  const tillAccountId = accountIdByCode.get(CODES.CASH_TILL);
  const tillCode = CODES.CASH_TILL;
  let openSessions = 0;
  let expectedOpenCash = 0;
  for (const session of tillSessions) {
    if (session.status === "OPEN") {
      openSessions += 1;
      const expected = expectedCashPaisa(session.openingFloatPaisa, session.movements);
      expectedOpenCash += expected;
      if (session.openingVoucherId && !voucherById.has(session.openingVoucherId)) {
        add("TILL_VOUCHER", `Open till session refers to a missing opening voucher: ${session.sessionNo}`, session.id);
      }
    } else if (session.status === "CLOSED") {
      const expected = expectedCashPaisa(session.openingFloatPaisa, session.movements);
      if (session.expectedCashPaisa !== expected) {
        add("TILL_EXPECTED", `Closed till expected cash does not match its movements: ${session.sessionNo}`, session.id);
      }
      if (
        session.actualCashPaisa === null ||
        session.differencePaisa === null ||
        session.differencePaisa !== session.actualCashPaisa - expected
      ) {
        add("TILL_DIFFERENCE", `Closed till difference is wrong: ${session.sessionNo}`, session.id);
      }
      if (session.closeVoucherId && !voucherById.has(session.closeVoucherId)) {
        add("TILL_VOUCHER", `Closed till session refers to a missing close voucher: ${session.sessionNo}`, session.id);
      }
      if (session.handoverVoucherId && !voucherById.has(session.handoverVoucherId)) {
        add("TILL_VOUCHER", `Closed till session refers to a missing handover voucher: ${session.sessionNo}`, session.id);
      }
    } else {
      add("TILL_STATUS", `Till session has an unknown status: ${session.sessionNo}`, session.id);
    }
    for (const movement of session.movements) {
      if (!movement.voucherId) {
        add("TILL_MOVEMENT_VOUCHER", `Till movement has no voucher link: ${session.sessionNo}`, movement.id);
        continue;
      }
      const voucher = voucherById.get(movement.voucherId);
      if (!voucher) {
        add("TILL_MOVEMENT_VOUCHER", `Till movement refers to a missing voucher: ${session.sessionNo}`, movement.id);
        continue;
      }
      const positive = movement.type !== "CASH_OUT" && movement.type !== "REFUND";
      const expectedNet = positive ? movement.amountPaisa : -movement.amountPaisa;
      if (netDebit(movement.voucherId, tillCode) !== expectedNet) {
        add(
          "TILL_MOVEMENT_GL",
          `Till movement does not match its Cash in Till line: ${session.sessionNo} (${movement.type})`,
          movement.id,
        );
      }
    }
  }
  if (openSessions > 1) {
    add("TILL_OPEN_MULTIPLE", `More than one till session is open`);
  }
  if (tillAccountId && glBalance(CODES.CASH_TILL) !== expectedOpenCash) {
    add(
      "TILL_CASH_GL",
      `Cash in Till ledger ${glBalance(CODES.CASH_TILL)} does not equal expected open drawer cash ${expectedOpenCash}`,
    );
  }

  return { ok: issues.length === 0, issues };
}

/** Short issue summary for error messages and forms. */
export function formatIntegrityIssues(report: IntegrityReport, limit = 3): string {
  const shown = report.issues.slice(0, limit).map((issue) => `${issue.code}: ${issue.message}`);
  const extra = report.issues.length - shown.length;
  const more = extra > 0 ? `; and ${extra} more issue${extra === 1 ? "" : "s"}` : "";
  return `${shown.join("; ")}${more}`;
}
