// Default NFRS for SMEs / NAS aligned Chart of Accounts.
// Codes are stable. Seeded accounts are marked isSystem = true.

export type AccountType = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "COGS" | "EXPENSE";

export type AccountClass =
  | "CURRENT_ASSET"
  | "NON_CURRENT_ASSET"
  | "CONTRA_ASSET"
  | "CURRENT_LIABILITY"
  | "NON_CURRENT_LIABILITY"
  | "EQUITY"
  | "REVENUE"
  | "CONTRA_REVENUE"
  | "DIRECT_COST"
  | "OPERATING_EXPENSE"
  | "OTHER_INCOME";

export type NormalBalance = "DEBIT" | "CREDIT";

export type CoaSeedAccount = {
  code: string;
  name: string;
  type: AccountType;
  classification: AccountClass;
  normalBalance: NormalBalance;
  parentCode?: string;
  isGroup?: boolean;
  isCash?: boolean;
  isTill?: boolean;
  isBank?: boolean;
  description?: string;
};

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  ASSET: "Asset",
  LIABILITY: "Liability",
  EQUITY: "Equity",
  INCOME: "Income",
  COGS: "Direct Cost (COGS)",
  EXPENSE: "Expense",
};

export const ACCOUNT_CLASS_LABELS: Record<AccountClass, string> = {
  CURRENT_ASSET: "Current Assets",
  NON_CURRENT_ASSET: "Non-Current Assets",
  CONTRA_ASSET: "Contra Assets",
  CURRENT_LIABILITY: "Current Liabilities",
  NON_CURRENT_LIABILITY: "Non-Current Liabilities",
  EQUITY: "Equity",
  REVENUE: "Revenue",
  CONTRA_REVENUE: "Contra Revenue",
  OTHER_INCOME: "Other Income",
  DIRECT_COST: "Direct Costs (COGS)",
  OPERATING_EXPENSE: "Operating Expenses",
};

export const ACCOUNT_CLASS_ORDER: AccountClass[] = [
  "CURRENT_ASSET",
  "NON_CURRENT_ASSET",
  "CONTRA_ASSET",
  "CURRENT_LIABILITY",
  "NON_CURRENT_LIABILITY",
  "EQUITY",
  "REVENUE",
  "CONTRA_REVENUE",
  "OTHER_INCOME",
  "DIRECT_COST",
  "OPERATING_EXPENSE",
];

/** Which classifications are valid for each account type. */
export const CLASSIFICATIONS_BY_TYPE: Record<AccountType, AccountClass[]> = {
  ASSET: ["CURRENT_ASSET", "NON_CURRENT_ASSET", "CONTRA_ASSET"],
  LIABILITY: ["CURRENT_LIABILITY", "NON_CURRENT_LIABILITY"],
  EQUITY: ["EQUITY"],
  INCOME: ["REVENUE", "CONTRA_REVENUE", "OTHER_INCOME"],
  COGS: ["DIRECT_COST"],
  EXPENSE: ["OPERATING_EXPENSE"],
};

/** Normal balance is derived from the classification, never chosen by hand. */
export function normalBalanceFor(classification: AccountClass): NormalBalance {
  if (classification === "CONTRA_ASSET") return "CREDIT";
  if (
    classification === "CURRENT_ASSET" ||
    classification === "NON_CURRENT_ASSET" ||
    classification === "CONTRA_REVENUE" ||
    classification === "DIRECT_COST" ||
    classification === "OPERATING_EXPENSE"
  ) {
    return "DEBIT";
  }
  return "CREDIT";
}

/** System account codes referenced by the posting engine. Keep in sync with agent.md. */
export const CODES = {
  CASH_TILL: "1000",
  PETTY_CASH: "1010",
  BANK_GROUP: "1020",
  RECEIVABLE: "1100",
  STUDENT_RECEIVABLE: "1150",
  INVENTORY_RETAIL: "1200",
  INVENTORY_CONSUMABLES: "1210",
  STAFF_ADVANCES: "1300",
  PPE: "1500",
  ACC_DEPRECIATION: "1510",
  PAYABLE: "2000",
  CUSTOMER_ADVANCES: "2100",
  COMMISSION_PAYABLE: "2150",
  SALARY_PAYABLE: "2160",
  STUDENT_ADVANCES: "2170",
  TAX_PAYABLE: "2200",
  CAPITAL: "3000",
  RETAINED_EARNINGS: "3100",
  CURRENT_YEAR_PL: "3200",
  SERVICE_REVENUE: "4000",
  PRODUCT_SALES: "4100",
  DISCOUNT_ALLOWED: "4200",
  TRAINING_DISCOUNT: "4210",
  OTHER_INCOME: "4300",
  TRAINING_INCOME: "4400",
  COGS_RETAIL: "5000",
  COGS_CONSUMABLES: "5100",
  SALARIES: "6000",
  RENT: "6010",
  UTILITIES: "6020",
  MARKETING: "6030",
  REPAIRS: "6040",
  BANK_CHARGES: "6050",
  CASH_OVER_SHORT: "6060",
  OTHER_EXPENSES: "6070",
} as const;

export const COA_SEED: CoaSeedAccount[] = [
  // ---------------- Assets ----------------
  { code: "1000", name: "Cash in Till", type: "ASSET", classification: "CURRENT_ASSET", normalBalance: "DEBIT", isCash: true, isTill: true, description: "Counter / till cash drawer" },
  { code: "1010", name: "Petty Cash / Vault", type: "ASSET", classification: "CURRENT_ASSET", normalBalance: "DEBIT", isCash: true, description: "Vault cash and petty cash" },
  { code: "1020", name: "Bank Accounts", type: "ASSET", classification: "CURRENT_ASSET", normalBalance: "DEBIT", isGroup: true, description: "Parent group for bank and QR settlement accounts" },
  { code: "1100", name: "Accounts Receivable", type: "ASSET", classification: "CURRENT_ASSET", normalBalance: "DEBIT", description: "Customer dues" },
  { code: "1150", name: "Student Fee Receivable", type: "ASSET", classification: "CURRENT_ASSET", normalBalance: "DEBIT", description: "Academy student fee dues" },
  { code: "1200", name: "Inventory - Retail Stock", type: "ASSET", classification: "CURRENT_ASSET", normalBalance: "DEBIT", description: "Retail products for sale" },
  { code: "1210", name: "Inventory - Salon Consumables", type: "ASSET", classification: "CURRENT_ASSET", normalBalance: "DEBIT", description: "Salon consumables held in stock" },
  { code: "1300", name: "Staff Advances", type: "ASSET", classification: "CURRENT_ASSET", normalBalance: "DEBIT", description: "Salary advances paid to staff and not yet recovered" },
  { code: "1500", name: "Property, Plant & Equipment", type: "ASSET", classification: "NON_CURRENT_ASSET", normalBalance: "DEBIT", description: "Salon chairs, equipment, furniture" },
  { code: "1510", name: "Accumulated Depreciation", type: "ASSET", classification: "CONTRA_ASSET", normalBalance: "CREDIT", description: "Accumulated depreciation on PPE" },

  // ---------------- Liabilities ----------------
  { code: "2000", name: "Accounts Payable", type: "LIABILITY", classification: "CURRENT_LIABILITY", normalBalance: "CREDIT", description: "Vendor dues" },
  { code: "2100", name: "Customer Advances & Package Liabilities", type: "LIABILITY", classification: "CURRENT_LIABILITY", normalBalance: "CREDIT", description: "Unearned revenue: prepaid packages and customer advances" },
  { code: "2150", name: "Staff Commission Payable", type: "LIABILITY", classification: "CURRENT_LIABILITY", normalBalance: "CREDIT", description: "Commissions earned by staff and not yet paid" },
  { code: "2160", name: "Staff Salary Payable", type: "LIABILITY", classification: "CURRENT_LIABILITY", normalBalance: "CREDIT", description: "Monthly salaries accrued and not yet paid" },
  { code: "2170", name: "Student Fee Advances", type: "LIABILITY", classification: "CURRENT_LIABILITY", normalBalance: "CREDIT", description: "Academy fees received before admission" },
  { code: "2200", name: "Duties & Taxes Payable (VAT/TDS)", type: "LIABILITY", classification: "CURRENT_LIABILITY", normalBalance: "CREDIT", description: "VAT and TDS payable to the government" },

  // ---------------- Equity ----------------
  { code: "3000", name: "Owner's Capital", type: "EQUITY", classification: "EQUITY", normalBalance: "CREDIT" },
  { code: "3100", name: "Retained Earnings", type: "EQUITY", classification: "EQUITY", normalBalance: "CREDIT" },
  { code: "3200", name: "Current Year Profit/Loss", type: "EQUITY", classification: "EQUITY", normalBalance: "CREDIT" },

  // ---------------- Income ----------------
  { code: "4000", name: "Service Revenue", type: "INCOME", classification: "REVENUE", normalBalance: "CREDIT", description: "Parlour services" },
  { code: "4100", name: "Retail Product Sales", type: "INCOME", classification: "REVENUE", normalBalance: "CREDIT", description: "Retail product sales" },
  { code: "4200", name: "Discount Allowed", type: "INCOME", classification: "CONTRA_REVENUE", normalBalance: "DEBIT", description: "Discounts given to customers (contra-revenue)" },
  { code: "4210", name: "Training Discount / Scholarship", type: "INCOME", classification: "CONTRA_REVENUE", normalBalance: "DEBIT", description: "Academy fee discounts, scholarships and waivers (contra-revenue)" },
  { code: "4300", name: "Other Income", type: "INCOME", classification: "OTHER_INCOME", normalBalance: "CREDIT" },
  { code: "4400", name: "Academy Training Fee Income", type: "INCOME", classification: "REVENUE", normalBalance: "CREDIT", description: "Tuition and training fees from academy courses" },

  // ---------------- Direct costs ----------------
  { code: "5000", name: "Cost of Goods Sold - Retail Products", type: "COGS", classification: "DIRECT_COST", normalBalance: "DEBIT" },
  { code: "5100", name: "Direct Salon Consumables Used", type: "COGS", classification: "DIRECT_COST", normalBalance: "DEBIT" },

  // ---------------- Operating expenses ----------------
  { code: "6000", name: "Staff Salaries & Commissions", type: "EXPENSE", classification: "OPERATING_EXPENSE", normalBalance: "DEBIT" },
  { code: "6010", name: "Rent", type: "EXPENSE", classification: "OPERATING_EXPENSE", normalBalance: "DEBIT" },
  { code: "6020", name: "Electricity & Water", type: "EXPENSE", classification: "OPERATING_EXPENSE", normalBalance: "DEBIT" },
  { code: "6030", name: "Marketing & Advertising", type: "EXPENSE", classification: "OPERATING_EXPENSE", normalBalance: "DEBIT" },
  { code: "6040", name: "Repairs & Maintenance", type: "EXPENSE", classification: "OPERATING_EXPENSE", normalBalance: "DEBIT" },
  { code: "6050", name: "Bank Charges", type: "EXPENSE", classification: "OPERATING_EXPENSE", normalBalance: "DEBIT" },
  { code: "6060", name: "Cash Over/Short", type: "EXPENSE", classification: "OPERATING_EXPENSE", normalBalance: "DEBIT" },
  { code: "6070", name: "Other Operating Expenses", type: "EXPENSE", classification: "OPERATING_EXPENSE", normalBalance: "DEBIT" },
];
