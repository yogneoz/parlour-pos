// Shared role and permission definitions. Safe for both client and server code.

export const USER_ROLES = ["ADMIN", "MANAGER", "SUPERVISOR", "CASHIER"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const EDITABLE_ROLES = ["MANAGER", "SUPERVISOR", "CASHIER"] as const;
export type EditableRole = (typeof EDITABLE_ROLES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  SUPERVISOR: "Supervisor",
  CASHIER: "Cashier",
};

export function normalizeUserRole(role: string | null | undefined): UserRole {
  const value = (role ?? "").trim().toUpperCase();
  return (USER_ROLES as readonly string[]).includes(value) ? (value as UserRole) : "CASHIER";
}

export function roleLabel(role: string | null | undefined): string {
  return ROLE_LABELS[normalizeUserRole(role)];
}

export type PermissionDefinition = {
  key: string;
  label: string;
  description: string;
};

export type PermissionGroup = {
  id: string;
  title: string;
  description: string;
  permissions: PermissionDefinition[];
};

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    id: "sales",
    title: "Sales & Customers",
    description: "Counter billing, sales records, returns, dues, wallet, appointments and statements.",
    permissions: [
      { key: "sales.pos", label: "POS Billing", description: "Create counter bills and take payments at the POS." },
      { key: "sales.discount_approval", label: "Discount Approval", description: "Approve discounts on POS bills and sale postings." },
      { key: "sales.list", label: "Sales & Receipts", description: "View sales bills, receipts and sale details." },
      { key: "sales.returns", label: "Sales Return", description: "Process sales returns and refunds." },
      { key: "sales.dues", label: "Dues Collection", description: "Collect due payments from customers." },
      { key: "sales.wallet", label: "Customer Wallet", description: "Top up and manage customer wallet balances." },
      { key: "sales.appointments", label: "Appointments", description: "Book and update customer appointments." },
      { key: "sales.statements", label: "Customer Statement", description: "View and print customer account statements." },
    ],
  },
  {
    id: "purchases",
    title: "Purchases & Stock",
    description: "Buying, vendor payments, stock, stocktake, expiry and labels.",
    permissions: [
      { key: "purchases.entry", label: "Purchase Entry", description: "Create purchase bills and receive stock from vendors." },
      { key: "purchases.returns", label: "Purchase Return", description: "Return purchased stock to vendors." },
      { key: "purchases.vendor_payments", label: "Vendor Payments", description: "Pay vendors and record vendor payments." },
      { key: "purchases.vendor_statements", label: "Vendor Statement", description: "View and print vendor account statements." },
      { key: "stock.inventory", label: "Stock & Inventory", description: "View stock, adjust quantities and set item stock levels." },
      { key: "stock.stocktake", label: "Stocktake", description: "Count stock and post stocktake differences." },
      { key: "stock.expiry", label: "Expiry & Batches", description: "Manage batch expiry, add batches and write off expired stock." },
      { key: "stock.labels", label: "SKU & Batch Labels", description: "Print SKU and batch labels." },
    ],
  },
  {
    id: "finance",
    title: "Finance & Accounts",
    description: "Till, settlements, journals, notes, reversals, ledgers and bank accounts.",
    permissions: [
      { key: "finance.till", label: "Till & Day", description: "Open and close the till and record cash movements." },
      { key: "finance.settlements", label: "QR Settlements", description: "Record QR settlement vouchers and fees." },
      { key: "finance.journals", label: "Journal & Expense", description: "Create manual journal and expense vouchers." },
      { key: "finance.notes", label: "Credit & Debit Notes", description: "Create credit and debit notes." },
      { key: "finance.reversals", label: "Voucher Reversal", description: "Reverse posted vouchers." },
      { key: "finance.accounts", label: "Chart of Accounts", description: "View and manage chart of accounts and ledgers." },
      { key: "finance.banks", label: "Bank Accounts", description: "View and manage bank accounts used by POS and settlements." },
    ],
  },
  {
    id: "payroll",
    title: "Payroll & Staff",
    description: "Payroll runs, staff payments, advances and staff records.",
    permissions: [
      { key: "payroll.runs", label: "Payroll Runs", description: "Create payroll runs, view payroll and print payslips." },
      { key: "payroll.payments", label: "Staff Payments", description: "Record salary and staff payments." },
      { key: "payroll.advances", label: "Staff Advances", description: "Give and repay staff advances." },
      { key: "staff.manage", label: "Staff & Pay", description: "Add staff, set commission rates and mark staff inactive." },
    ],
  },
  {
    id: "academy",
    title: "Academy",
    description: "Students, courses, batches and fee collection.",
    permissions: [
      { key: "academy.students", label: "Students", description: "Add and edit students, admissions and enrollment status." },
      { key: "academy.courses", label: "Courses & Batches", description: "Create courses and batches." },
      { key: "academy.fees", label: "Fees & Dues", description: "Collect academy fees and dues." },
      { key: "academy.fee_adjustments", label: "Fee Adjustments", description: "Apply advances, waive fees and refund fees." },
    ],
  },
  {
    id: "reports",
    title: "Reports & Tax",
    description: "Business reports and VAT returns.",
    permissions: [
      { key: "reports.view", label: "Reports", description: "View and export business reports." },
      { key: "reports.vat", label: "VAT Returns", description: "View and save VAT returns." },
    ],
  },
  {
    id: "masters",
    title: "Master Data & Setup",
    description: "Items, categories, customers and vendors.",
    permissions: [
      { key: "masters.items", label: "Items & Services", description: "Add and edit items, services and prices." },
      { key: "masters.categories", label: "Item Categories", description: "Add and edit item categories." },
      { key: "masters.customers", label: "Customers", description: "Add and edit customers." },
      { key: "masters.vendors", label: "Vendors", description: "Add and edit vendors." },
    ],
  },
  {
    id: "administration",
    title: "Administration",
    description: "Backups, company profile, user access, demo data, setup, audit log, roles, BS calendar and fiscal years.",
    permissions: [
      { key: "admin.backup", label: "Backup & Restore", description: "Create, download and restore database backups, and change backup settings." },
      { key: "admin.company", label: "Company Profile", description: "Edit company identity, logo, PAN/VAT tax payer type and VAT rate." },
      { key: "admin.users", label: "User Access", description: "Add users, disable sign-in, change roles, reset PINs and set per-user permissions." },
      { key: "admin.demo", label: "Demo Data", description: "Reset or clear practice data." },
      { key: "admin.setup", label: "Opening Balances & Setup", description: "Post opening balances and import customers, vendors and items from CSV." },
      { key: "admin.audit", label: "Audit Log", description: "View the audit log of app actions." },
      { key: "admin.roles", label: "Roles & Permissions", description: "View and change what Manager, Supervisor and Cashier can do." },
      { key: "admin.bs_calendar", label: "BS Calendar", description: "Manage BS calendar years and calendar imports." },
      { key: "admin.fiscal_years", label: "Fiscal Years", description: "Create, edit and delete fiscal years and run year-end close." },
    ],
  },
];

export const ALL_PERMISSION_KEYS: string[] = PERMISSION_GROUPS.flatMap((group) =>
  group.permissions.map((permission) => permission.key),
);

const ALL_PERMISSION_SET = new Set(ALL_PERMISSION_KEYS);

// Any of these permissions opens the Settings area and shows only the allowed sections.
export const SETTINGS_AREA_PERMISSIONS: string[] = ALL_PERMISSION_KEYS.filter((key) =>
  key.startsWith("admin."),
);

export const DEFAULT_ROLE_PERMISSIONS: Record<EditableRole, readonly string[]> = {
  MANAGER: ALL_PERMISSION_KEYS.filter((key) => !key.startsWith("admin.")),
  SUPERVISOR: [
    "sales.pos",
    "sales.list",
    "sales.returns",
    "sales.dues",
    "sales.wallet",
    "sales.appointments",
    "sales.statements",
    "sales.discount_approval",
    "purchases.entry",
    "purchases.returns",
    "purchases.vendor_payments",
    "purchases.vendor_statements",
    "stock.inventory",
    "stock.stocktake",
    "stock.expiry",
    "stock.labels",
    "finance.till",
    "finance.settlements",
    "finance.notes",
    "finance.reversals",
    "academy.students",
    "academy.courses",
    "academy.fees",
    "reports.view",
    "masters.items",
    "masters.categories",
    "masters.customers",
    "masters.vendors",
  ],
  CASHIER: [
    "sales.pos",
    "sales.list",
    "sales.returns",
    "sales.dues",
    "sales.wallet",
    "sales.appointments",
    "sales.statements",
    "stock.inventory",
    "stock.stocktake",
    "stock.expiry",
    "stock.labels",
    "finance.till",
    "academy.students",
    "academy.fees",
    "masters.customers",
  ],
};

export function defaultPermissionsForRole(roleInput: string | null | undefined): string[] {
  const role = normalizeUserRole(roleInput);
  if (role === "ADMIN") return [...ALL_PERMISSION_KEYS];
  const allowed = new Set(DEFAULT_ROLE_PERMISSIONS[role]);
  return ALL_PERMISSION_KEYS.filter((key) => allowed.has(key));
}

export function defaultPermissionMatrix(): Record<UserRole, string[]> {
  return {
    ADMIN: [...ALL_PERMISSION_KEYS],
    MANAGER: defaultPermissionsForRole("MANAGER"),
    SUPERVISOR: defaultPermissionsForRole("SUPERVISOR"),
    CASHIER: defaultPermissionsForRole("CASHIER"),
  };
}

export function isPermissionKey(value: string): boolean {
  return ALL_PERMISSION_SET.has(value);
}

export function hasPermission(permissions: readonly string[], permission: string): boolean {
  return permissions.includes(permission);
}

export function orderedPermissionKeys(values: Iterable<string>): string[] {
  const set = new Set(values);
  return ALL_PERMISSION_KEYS.filter((key) => set.has(key));
}

export function permissionGroupFor(key: string): PermissionGroup | undefined {
  return PERMISSION_GROUPS.find((group) => group.permissions.some((item) => item.key === key));
}
