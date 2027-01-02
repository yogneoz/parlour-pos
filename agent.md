# agent.md — Parlour POS (Offline-First POS, Inventory & NFRS/NAS Accounting PWA)

This file is the working guide for every agent that edits this repository. Read it first.
Update the **Phase Status** and **Change Log** sections after each completed phase.
Keep `AGENTS.md` (Next.js generated rules) in mind: this is Next.js 16 — read
`node_modules/next/dist/docs/` before using an unfamiliar API.

## 1. Product

Local-first, offline-ready POS, Inventory and double-entry accounting web app for a beauty
parlour and retail shop in Nepal.

- Runs on one Windows PC over shop Wi-Fi (LAN). Bind to `0.0.0.0`.
- Installable as a PWA on Windows, Android and iOS.
- 100% offline. No cloud. No external CDN. No third-party auth.
- Jurisdiction: Nepal. Currency NPR. NFRS for SMEs / NAS aligned.
- Fiscal years are user-created rows in the `FiscalYear` table with BS start and end dates. The app does not create them from the BS calendar. Vouchers link to their fiscal year.

## 2. Stack

| Part | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router, TypeScript, Turbopack) |
| UI | Tailwind CSS v4, shadcn/ui style components (`src/components/ui`), lucide-react |
| DB | SQLite via Prisma 6 (`prisma/parlour.db`), WAL mode |
| Dates | Own BS calendar engine (`src/lib/dates.ts` + `src/lib/bs-calendar.ts`): bundled BS 2000-2090 baseline seeded to `BsCalendarYear`; later years added from Settings → BS Calendar. `nepali-date-converter` stays only for the checks in `scripts/verify-bs-calendar.ts` |
| Auth | Local username + PIN, optional password (bcrypt), passkey (WebAuthn ES256), HMAC-signed httpOnly session cookie |
| PWA | `public/manifest.json`, `public/sw.js`, local icons |

## 3. Hard Rules (never break these)

1. **No floats for money or stock valuation.** All amounts are integer paisa (`Int` in
   DB, `10050` = Rs. 100.50). Parse and format with `src/lib/money.ts` only. The largest
   value is `MAX_PAISA` (Prisma Int limit, about Rs. 2.14 crore).
2. **Dual date invariant.** Every financial document stores `adDate: DateTime` and
   `bsDate: String "YYYY-MM-DD"` and `bsFiscalYear: String "2083/84"`. Use
   `src/lib/dates.ts`. Stored AD dates are normalized to 12:00 UTC of the Nepal civil day.
3. **Balanced double entry.** Every posting must satisfy `sum(debitPaisa) === sum(creditPaisa)`
   inside one Prisma transaction. Use `assertBalanced()` from `src/lib/accounting/voucher.ts`.
4. **Immutability.** Posted vouchers are never updated or deleted. Corrections use a
   reversal voucher or credit/debit note with user id and timestamp. Every write is
   recorded in `AuditLog`.
5. **No external network at runtime.** No Google Fonts, no CDN scripts, no telemetry.
   Fonts are the local system stack. Only exception: the optional admin-triggered
   "Check for update" on Settings → BS Calendar reads one JSON data file from a fixed URL
   and saves nothing until the admin clicks Apply.
6. **Till gate.** No POS sale is allowed unless a TillSession is `OPEN` (Phase 2/3).
7. **Server-side auth.** `src/proxy.ts` is only an optimistic guard. Every page, server
   action and route handler calls `requireUser()` or `requirePermission(key)`. Shared pages
   (shell, overview, account, receipt, search, fiscal-year switcher) keep `requireUser()`.
   See `src/lib/permissions.ts` for roles, keys and default grants.
8. **Work phase by phase.** Do not start the next phase until the current phase builds,
   migrates, seeds and passes `npm run check`. Stop and ask for confirmation.

## 4. Commands

```bash
npm install                 # install dependencies
npm run db:migrate          # prisma migrate dev (creates prisma/parlour.db with WAL)
npm run db:seed             # company profile, users, NFRS Chart of Accounts, BS calendar baseline
npm run db:generate         # prisma generate
npm run db:backfill-stock   # post cutover opening stock ledger rows for stock already on hand (safe to rerun)
npm run db:backfill-sku     # fill missing item SKUs and convert them to upper case (safe to rerun)
npm run dev                 # dev server on http://0.0.0.0:3000
npm run build               # production build
npm run start               # production server on http://0.0.0.0:3000
npm run check               # verification scripts for all phases and follow-ups (temporary backup folder, each cleans up its data)
npm run icons               # regenerate PWA PNG icons
```

First-time setup on a new PC: copy `.env.example` to `.env`, set a random `AUTH_SECRET`,
then run `npm install`, `npm run db:migrate`, `npm run db:seed`.

Default logins (change these PINs in My Account after first sign-in):

| User | PIN | Role |
| --- | --- | --- |
| `admin` | `1234` | ADMIN |
| `cashier` | `1111` | CASHIER |

Overrides: `SEED_ADMIN_PIN`, `SEED_CASHIER_PIN` (must be 4 to 8 digits).

## 5. Layout

```
prisma/schema.prisma        data model (SQLite)
prisma/seed.ts              idempotent seed: company, users, COA
src/lib/db.ts               Prisma singleton; ensures WAL + busy_timeout
src/lib/dates.ts            AD <-> BS, fiscal year, formatting
src/lib/bs-calendar.ts       BS calendar engine: month lengths, AD <-> BS, runtime cache
src/lib/bs-calendar-seed.ts  bundled BS 2000-2090 month day counts + Baisakh 1 AD starts
src/lib/bs-calendar-server.ts  loads BsCalendarYear rows into the cache at request time
src/lib/bs-calendar-service.ts  validate/save BS years, CSV/JSON import, online check, audit
src/lib/money.ts            paisa parse/format (string math, no floats)
src/lib/coa.ts              NFRS/NAS Chart of Accounts seed data + type/class rules
src/lib/accounting/voucher.ts  balance invariant helper
src/lib/accounting/post.ts  postVoucher() (only write path), reverseVoucher(), voucher numbering, audit()
src/lib/reversal-service.ts reversePostedVoucher(): reversal ledger + stock / WAC / till side effects
src/lib/stock-ledger.ts applyStockMovement() shared stock writer, stock value/WAC helpers, cutover opening entry
src/lib/security-service.ts shop profile edit, user create/disable/enable, own PIN change, PIN reset
src/lib/auth/              password hash, session token, current user, login throttle, server actions
src/lib/auth/webauthn.ts   local WebAuthn passkey verification (CBOR/COSE, ES256 DER, "none" attestation, challenge cookie)
src/lib/passkey-client.ts  browser passkey sign-in and setup helpers
src/lib/accounting/inventory.ts  qtyValuePaisa, averageCostFromValue, nextWeightedAverage (WAC, integer BigInt math)
src/lib/accounting/parties.ts    customer / vendor sub-ledger balance from AR / AP lines
src/lib/till.ts             denominations, movement signs, expected cash formula
src/lib/till-service.ts     openTill / addTillMovement / closeTill (take a tx; opening float + handover vouchers)
src/lib/sales.ts            payment mode labels; src/lib/stock.ts adjustment types; src/lib/pos-types.ts
src/lib/sales-service.ts    createSale (POS billing, split payments, retail and consumable COGS, stock, till movement)
src/lib/service-consumables.ts  service-to-consumable link sync and audit
src/lib/demo-data.ts        clearPracticeData / seedDemoData / resetDemoData for practice records
src/lib/dues-service.ts     collectCustomerDue (Receipt voucher)
src/lib/credit.ts           credit days, due date snapshot, overdue days
src/lib/due-bills.ts        open bills with due dates and overdue days (FIFO settlement)
src/lib/payments.ts         QR / wallet provider list, validation and labels
src/lib/settlement-service.ts  listPendingQrCollections + recordSettlement: pending QR collections and posted payout vouchers (SET-<year>-NNNN)
src/lib/vat-return-service.ts  BS-month VAT figures, previous-month credit carry, draft/file lock
src/lib/purchases-service.ts  createPurchase (WAC), payVendor, adjustStock
src/lib/manual-voucher-service.ts  postManualVoucher: balanced JOURNAL / expense PAYMENT / CREDIT_NOTE / DEBIT_NOTE vouchers with optional party
src/lib/manual-voucher-input.ts    parseManualVoucherForm helper for voucher entry server actions
src/lib/quantity.ts         quantities as integer milli-units (qty x 1000)
src/lib/forms.ts            server-action form field parsers + ActionState
src/lib/reports/            report document model, period, balances, builders (incl. Stock Ledger), CSV + PDF writer
src/lib/reports/party-statements.ts  customer and vendor statements from AR/AP party sub-ledger lines
src/lib/backup-service.ts   SQLite VACUUM INTO backup, till-close auto backup + rotation, daily backup + second-copy mirror, validation, restore with safety copy
src/lib/tax.ts              VAT helper (percent rate -> integer paisa, half-up)
src/lib/batches.ts          expiry batches (FIFO consume, batch links, return/reversal restore, open batch list)
src/lib/sku.ts              SKU normalisation, case-insensitive uniqueness, auto codes (SRV-/PRD-/CON-) and backfill
src/lib/returns-service.ts  partial sales returns and purchase returns
src/lib/wallet-service.ts   customer wallet top-up, balance, ledger posting
src/lib/staff-service.ts    staff master, pay type (commission / salary / both), salary revision history, staff code (STF-####)
src/lib/payroll-service.ts  monthly payroll runs, staff salary/commission payments, advances and repayments
src/lib/academy-service.ts  courses, batches, student profiles, admissions, fee receipts, advance application, waivers, refunds
src/lib/accounting/control-accounts.ts  per-staff and per-student control-account balances from tagged voucher lines
src/lib/appointments-service.ts  appointments and double-booking check
src/lib/stocktake-service.ts     physical stocktake and value difference voucher
src/lib/csv.ts              dependency-free CSV parser
src/lib/opening-service.ts  opening dues, payables and stock (OPENING voucher)
src/lib/setup-service.ts    CSV import for customers, vendors and items
src/lib/accounting/fiscal-year.ts  year-end close to Retained Earnings and FY lock
src/lib/accounting/post.ts  postVoucher() (only write path), reverseVoucher(), voucher numbering, audit(), closed-FY guard
src/lib/backup-age.ts       pure backup age text + 24-hour stale flag for the dashboard
src/components/reports/     period filter, report toolbar, print button, printable sheet
src/components/statements/  party statement screen view
src/components/voucher-entry-form.tsx  shared voucher entry form (journal, expense, credit/debit notes)
src/components/sidebar-nav.tsx  grouped menu with search, expand/collapse, saved width, drag resize and mobile drawer
src/proxy.ts                route guard (Next 16 proxy = old middleware)
src/app/login/              PIN, password and passkey login page
src/app/(app)/              protected shell: dashboard, chart of accounts, till
src/app/(app)/till/         open till, cash in/out, close & reconcile
src/app/(app)/journals/     manual journal & expense voucher entry (finance.journals) + recent manual vouchers
src/app/(app)/notes/        credit & debit note entry (finance.notes) + recent notes
src/app/(app)/reversals/    Voucher Reversal list + voucher detail (finance.reversals), reversal action
src/app/(app)/pos/          POS terminal (items, cart, discount, customer, split payments)
src/app/(app)/sales/        recent sales with receipt links
src/app/receipt/[id]/       printable receipt (80mm thermal or A4) outside the app shell
src/app/(app)/dues/         customer outstanding dues + due collection + overdue bills
src/app/(app)/account/      My Account: own PIN, password and passkeys
src/app/(app)/masters/categories/  item categories
src/app/(app)/settlements/  QR & wallet settlements (pending collections + posted payout vouchers)
src/app/(app)/vat-returns/  monthly VAT return tracker (reports.vat)
src/app/(app)/purchases/    purchase bills list + new purchase entry
src/app/(app)/vendor-payments/  vendor payables + payment vouchers
src/app/(app)/inventory/    stock on hand at WAC + stock adjustments
src/app/(app)/masters/      banks, customers, vendors, items (list + ?edit= form)
src/app/(app)/reports/      report hub + /reports/[slug] viewer (all 18 reports)
src/app/(app)/payroll/      payroll runs, payslips, staff payments, advances and staff account pages (admin)
src/app/(app)/academy/      courses and batches, student profiles, admissions, fees and dues, fee receipt print (admin edits, cashier fee collection)
src/app/(app)/statements/   customer and vendor statement screens (opening, entries, closing)
src/app/api/reports/        GET /api/reports/[slug]/export (CSV or PDF)
src/app/api/auth/passkey/  passkey options/verify routes for login and registration
src/app/(app)/settings/     Settings & Backup page (admin): shop profile (incl. VAT), users, PIN forms, backups, daily + second copy
src/app/(app)/settings/audit/  Audit log viewer (admin, latest 200 entries, search)
src/app/(app)/settings/setup/   Opening balances and CSV import (admin)
src/app/(app)/settings/year-end/  Year-end close and fiscal year lock (admin)
src/app/(app)/settings/bs-calendar/  BS Calendar admin screen: add year, file import, optional online check, year list
src/app/(app)/returns/      Sales Return list and entry form; /returns/purchases is Purchase Return list
src/app/(app)/wallet/       Customer wallet top-ups and balances
src/app/(app)/masters/staff/  Staff master with commission rate
src/app/(app)/appointments/ Appointment day view and booking
src/app/(app)/inventory/stocktake/  Physical stocktake
src/app/(app)/inventory/expiry/     Batches nearing expiry and write-off
src/components/idle-lock.tsx  Idle lock overlay after 15 minutes without activity
data/bs-calendar.json       published BS calendar update feed read by the optional online check
LAN_HTTPS.md                LAN HTTPS setup guide for PWA install on phones
scripts/https-proxy.mjs     dependency-free Node HTTPS reverse proxy for the LAN
src/app/api/backups/        GET /api/backups/[name] backup download (admin)
public/manifest.json        PWA manifest
public/sw.js                service worker (shell cache, offline fallback)
public/offline.html         offline fallback page
scripts/generate-icons.mjs  writes public/icons/*.png (no external deps)
scripts/verify-phase1.ts    checks for Phase 1 invariants
scripts/verify-phase2.ts    checks for Phase 2 masters & till (rolled back)
scripts/verify-accounts.ts  checks for Chart of Accounts groups, child ledgers, unique codes, 1020 bank rules, locked Bank flag and BankAccount sync (rolled back)
scripts/verify-phase3.ts    checks for Phase 3 posting, POS, dues, purchases, stock (rolled back)
scripts/verify-phase4.ts    checks for Phase 4 reports, CSV/PDF export and backups
scripts/verify-reversal.ts  checks for voucher reversal side effects, guards and reports (rolled back)
scripts/verify-stock-ledger.ts  checks for the stock movement ledger, shared stock update, opening entry, reversals and Stock Ledger report tie (rolled back)
scripts/verify-security.ts  checks for shop profile, users, PINs, audit entries, login and discount-approval throttle (rolled back)
scripts/verify-auto-backup.ts  checks for till-close backups, rotation and backup age helper (temp folder, audit cleanup)
scripts/verify-till-ledger.ts  checks for till opening float / closing handover ledger vouchers (rolled back)
scripts/verify-manual-voucher.ts  checks for manual journal/expense vouchers, optional party, validation and reversal (rolled back)
scripts/verify-credit-debit-notes.ts  checks for credit/debit notes, optional party, validation and reversal (rolled back)
scripts/verify-party-statements.ts  checks for customer/vendor statements, opening/closing balances and reversals (rolled back)
scripts/verify-followups.ts  checks for the follow-up pack: returns, VAT, wallet, staff/commission, stocktake/batches, opening/CSV, year-end lock, discount approval + threshold + lockout + report, backup daily + second copy, reports (rolled back, lockout rows cleaned)
scripts/permission-routes.ts  route-to-permission list for every page, layout, server action file and API route
scripts/verify-route-guards.ts  fails when a protected route is missing from the list, has no guard, or an exported action or handler has no guard
scripts/verify-consumables.ts  checks for base-unit consumables, service links, POS usage, cost posting, partial/full returns, reversals (rolled back)
scripts/verify-features.ts  checks for credit due dates, categories in MIS, pending QR collections and settlement vouchers/fees, VAT returns, password hashing, passkey verification (rolled back)
scripts/verify-payroll.ts  checks for staff salary basis and revisions, payroll posting/reversal, advances, commission per staff, payments and Payroll Register report (rolled back)
scripts/verify-academy.ts  checks for courses, batches, student profiles, admissions, fee receipts, advances, waivers, refunds, reversal guards and Academy Fees report (rolled back)
scripts/verify-bs-calendar.ts  checks for BS calendar seed, full BS 2000-2090 parity with the package, out-of-range messages, add/import/online parsing and audit (test years removed at the end)
scripts/verify-dual-date.ts  checks for the dual-date write guards, BS snapshot gaps, write paths for expiry / year-end close / VAT filing / price history, and the backfill (rolled back)
scripts/backfill-dual-dates.ts  fills missing BS snapshots on old rows after migration (`npm run db:backfill-dates`)
scripts/backfill-stock-opening.ts  posts cutover opening stock ledger rows for stock already on hand (`npm run db:backfill-stock`, safe to rerun)
```

## 6. NFRS / NAS Chart of Accounts (seed)

| Code | Account | Type | Class |
| --- | --- | --- | --- |
| 1000 | Cash in Till | ASSET | CURRENT_ASSET |
| 1010 | Petty Cash / Vault | ASSET | CURRENT_ASSET |
| 1020 | Bank Accounts (group) | ASSET | CURRENT_ASSET |
| 1100 | Accounts Receivable | ASSET | CURRENT_ASSET |
| 1150 | Student Fee Receivable | ASSET | CURRENT_ASSET |
| 1200 | Inventory - Retail Stock | ASSET | CURRENT_ASSET |
| 1210 | Inventory - Salon Consumables | ASSET | CURRENT_ASSET |
| 1300 | Staff Advances | ASSET | CURRENT_ASSET |
| 1500 | Property, Plant & Equipment | ASSET | NON_CURRENT_ASSET |
| 1510 | Accumulated Depreciation | ASSET | CONTRA_ASSET |
| 2000 | Accounts Payable | LIABILITY | CURRENT_LIABILITY |
| 2100 | Customer Advances & Package Liabilities | LIABILITY | CURRENT_LIABILITY |
| 2150 | Staff Commission Payable | LIABILITY | CURRENT_LIABILITY |
| 2160 | Staff Salary Payable | LIABILITY | CURRENT_LIABILITY |
| 2170 | Student Fee Advances | LIABILITY | CURRENT_LIABILITY |
| 2200 | Duties & Taxes Payable (VAT/TDS) | LIABILITY | CURRENT_LIABILITY |
| 3000 | Owner's Capital | EQUITY | EQUITY |
| 3100 | Retained Earnings | EQUITY | EQUITY |
| 3200 | Current Year Profit/Loss | EQUITY | EQUITY |
| 4000 | Service Revenue | INCOME | REVENUE |
| 4100 | Retail Product Sales | INCOME | REVENUE |
| 4200 | Discount Allowed | INCOME | CONTRA_REVENUE |
| 4210 | Training Discount / Scholarship | INCOME | CONTRA_REVENUE |
| 4300 | Other Income | INCOME | OTHER_INCOME |
| 4400 | Academy Training Fee Income | INCOME | REVENUE |
| 5000 | Cost of Goods Sold - Retail Products | COGS | DIRECT_COST |
| 5100 | Direct Salon Consumables Used | COGS | DIRECT_COST |
| 6000 | Staff Salaries & Commissions | EXPENSE | OPERATING_EXPENSE |
| 6010 | Rent | EXPENSE | OPERATING_EXPENSE |
| 6020 | Electricity & Water | EXPENSE | OPERATING_EXPENSE |
| 6030 | Marketing & Advertising | EXPENSE | OPERATING_EXPENSE |
| 6040 | Repairs & Maintenance | EXPENSE | OPERATING_EXPENSE |
| 6050 | Bank Charges | EXPENSE | OPERATING_EXPENSE |
| 6060 | Cash Over/Short | EXPENSE | OPERATING_EXPENSE |
| 6070 | Other Operating Expenses | EXPENSE | OPERATING_EXPENSE |

Bank accounts (e.g. Nabil, NIC Asia, Global IME, eSewa/Fonepay settlement) are created
under 1020 in Phase 2 with `isBank = true`.

## 7. Posting Rules (implemented in Phase 3, keep the COA consistent)

- POS sale (`SALES` voucher, `INV-<bsYear>-NNNN`): Dr Cash in Till (cash part), Dr each
  bank ledger (bank/QR part), Dr Accounts Receivable 1100 (credit part, party = customer),
  Dr Discount Allowed 4200 for a bill-level discount; Cr Service Revenue 4000 (services) and
  Cr Retail Product Sales 4100 (products) at gross line value. Retail products also
  Dr COGS - Retail 5000, Cr Inventory - Retail Stock 1200 at weighted average cost.
- Due collection (`RECEIPT`): Dr Cash in Till or Bank, Cr Accounts Receivable 1100 (party = customer).
- Purchase (`PURCHASE`): Dr Inventory - Retail 1200 (products) / Inventory - Consumables 1210
  (salon consumables) at line value, Cr Cash in Till, Bank or Accounts Payable 2000 (party = vendor).
- Vendor payment (`PAYMENT`): Dr Accounts Payable 2000 (party = vendor), Cr Cash in Till or Bank.
- Stock adjustment (`STOCK_ADJUSTMENT`): Dr Direct Salon Consumables Used 5100 (consumables)
  or COGS - Retail 5000 (products) at weighted average cost, Cr the matching inventory account.
- Service consumables: salon consumables use base units (ml, g, pcs). A POS service line can
  record actual used consumables: staff search and pick each consumable on the bill (service
  links list usual consumables first as hints; nothing is added automatically). The
  `SALES` voucher adds Dr 5100 Direct Salon Consumables Used / Cr 1210 Inventory - Salon
  Consumables at weighted average cost, snapshots each use in `SaleConsumable` (qty, unit,
  unit cost, cost, service line) and deducts stock + FIFO batches. Sales returns restore the
  proportional recorded usage in `SalesReturnConsumable` with Dr 1210 / Cr 5100 at recorded
  cost and update weighted average cost; sale and return reversals put stock and cost back.
- Contra: Dr Bank, Cr Cash in Till (or reverse).
- Till over/short: post to 6060 Cash Over/Short.
- VAT (follow-up pack): `CompanyProfile.vatEnabled` / `vatRatePercent` (whole percent 1-100)
  switch VAT on. Sale prices are before VAT; output VAT is added on taxable after line and bill
  discounts and credited to 2200; purchase VAT is debited to 2200; sales returns debit 2200,
  purchase returns credit 2200. TDS is not calculated.
- Additional follow-up postings: sales return (`SALES_RETURN` SRN): reverse revenue, discount
  and output VAT, restock retail products at original sale cost, refund by cash (REFUND till
  movement), bank or customer due; purchase return (`PURCHASE_RETURN` PRN): Dr AP, Cr inventory
  at purchase cost, Cr 2200 for reversed input VAT; wallet top-up (RECEIPT, Dr till/bank, Cr
  2100 Customer Advances), wallet payment (Dr 2100); staff commission on sale lines (Dr 6000,
  Cr 2150); opening balances (`OPENING` OPN, other side to 3000); stocktake (`STOCK_ADJUSTMENT`
  against 5000/5100); year-end close (`CLOSING` CLS, income/expense to 3100 Retained
  Earnings).
- Payroll and academy: payroll run (`JOURNAL` JV, `PRL-<bsYear>-NNNN`) Dr 6000 basic + allowance /
  Cr 2160 net salary payable per staff, Cr 1300 advance recovered per staff, Cr 2200 TDS.
  Salary/commission payment (`PAYMENT` PAY): Dr 2160 and/or Dr 2150 per staff / Cr Cash or Bank.
  Advance given (`PAYMENT`): Dr 1300 / Cr Cash or Bank; advance repayment (`RECEIPT` RCP):
  Dr Cash or Bank / Cr 1300. Academy admission invoice (`JOURNAL` JV, `ENR-<bsYear>-NNNN`):
  Dr 1150 net fee per student, Dr 4210 discount / Cr 4400 gross fee. Fee receipt (`RECEIPT`):
  Dr Cash or Bank / Cr 1150 per student (till movement `FEE_COLLECTION`) or Cr 2170 for an
  advance fee. Advance application (`JOURNAL`): Dr 2170 / Cr 1150 per student. Waiver
  (`JOURNAL`): Dr 4210 / Cr 1150 per student. Refund (`CREDIT_NOTE` CRN): Dr 4400 / Cr Cash
  or Bank. Staff commission at sale stays Dr 6000 / Cr 2150 per staff (`partyType STAFF`).

## 8. Phase 2 masters & till

Models added: `BankAccount` (1:1 ledger under 1020, codes 1021–1099), `Customer`,
`Vendor`, `Item`, `TillSession`, `TillMovement`.

- **Chart of Accounts:** system accounts (`isSystem`) are locked. Custom accounts derive
  `normalBalance` from classification via `normalBalanceFor()`. Needs the Chart of Accounts permission. "Add Account Group"
  creates header-only groups; child ledgers are added from a group row's "Add child ledger"
  link. A new ledger needs a parent group, inherits its type and class, and takes postings;
  groups can nest through the optional parent group, but Bank Accounts (1020) accepts ledgers
  only (no child groups). Account codes must be unique. The list shows the parent tree with
  indented children. Accounts with voucher lines or child accounts cannot change type/class.
  Flag checkboxes are stacked vertically with a short note each: Group (read only), Till,
  Cash, Bank, Active. Cash, Till and Bank apply to Asset ledgers only. A ledger with
  `isBank = true` has a 1:1 `BankAccount` record: bank fields (bank name, account number,
  branch, type) create or update it and keep name/active in sync. Every ledger under 1020
  Bank Accounts has the Bank flag and bank fields forced (create and edit; codes 1021-1099).
  Removing the Bank flag is blocked when the ledger has postings.
- **Bank accounts:** needs the Bank Accounts permission. Creating one auto-creates ledger 10xx under 1020 with
  `isBank = true`. Editing syncs the ledger name and active flag. Chart of Accounts bank
  edits stay in sync with the linked bank record.
- **Customers / vendors / items:** admin and cashier. Deactivate with the Active checkbox;
  no hard delete. Item kinds: `SERVICE`, `RETAIL_PRODUCT`, `SALON_CONSUMABLE`. SKU and
  barcode are optional and unique. Reorder level stored as `reorderLevelMilli`.
- **Till:** only one OPEN session at a time. `openTill` stores the business dual date
  (`adDate`, `bsDate`, `bsFiscalYear`) and session number `TILL-<bsYear>-0001`.
  Optional denomination counter for Rs. 1000, 500, 100, 50, 20, 10, 5; if counts are
  entered, the amount must equal their total.
- **Opening float in the ledger:** when the float is above zero, `openTill` requires a
  source account (active, non-group, not Cash in Till) and posts Dr Cash in Till / Cr source:
  `CONTRA` if the source is cash or bank, else `RECEIPT`. The session stores
  `openingAccountId` and `openingVoucherId`. A zero float posts no voucher and needs no source.
  The till page opens with the float source picker (defaults to 1010 Petty Cash).
- **Cash in/out:** each movement posts a voucher in the same transaction against a chosen
  counterpart account: Contra (cash/bank or petty cash), Payment (expense), Receipt
  (other). Lines: cash out = Dr counterpart / Cr Cash in Till; cash in = reverse.
- **Till close:** expected = opening float + CASH_IN + CASH_SALE + DUE_COLLECTION − CASH_OUT
  − REFUND (`expectedCashPaisa`). Any difference posts a `TILL_CLOSE` voucher against 6060
  Cash Over/Short (over: Dr Cash in Till / Cr 6060; short: Dr 6060 / Cr Cash in Till).
  Then the counted cash is handed over: when actual cash is above zero, a destination account
  is required (same validation as the source) and `closeTill` posts Dr destination /
  Cr Cash in Till — `CONTRA` if cash/bank, else `PAYMENT` — storing `closingAccountId` and
  `handoverVoucherId`. Cash in Till is zero after a normal close, and the cash flow statement
  skips the internal cash/bank transfers. Sessions opened before float posting get the missing
  opening voucher at close against the handover account. Closed sessions are locked; there is
  no reopen. Till vouchers (opening float, over/short, cash handover) cannot be reversed.
  The till page shows the chosen source/destination and voucher numbers, and both forms have an
  account picker (defaults to 1010 Petty Cash, else the first cash/bank account).
- **Voucher numbering:** `postVoucher()` in `src/lib/accounting/post.ts` assigns
  `PREFIX-<bsYear>-NNNN` per type and fiscal year (SALES INV, RECEIPT RCP, PAYMENT PAY,
  PURCHASE PUR, CONTRA CNT, JOURNAL JV, REVERSAL REV, CREDIT_NOTE CRN, DEBIT_NOTE DBN,
  STOCK_ADJUSTMENT STK, TILL_CLOSE TCL). Phase 3 must post sales/purchases through it.
- **Phase 3 hook:** add sales-side movements as `CASH_SALE` / `DUE_COLLECTION` / `REFUND`
  rows on `TillMovement` so the existing expected-cash formula includes them.

## 9. Phase 3 sales, dues, purchases & stock

Models added by migration `phase3_sales_purchases`: `Sale`, `SaleItem`, `SalePayment`,
`DueReceipt`, `Purchase`, `PurchaseLine`, `VendorPayment`, `StockAdjustment`. `Item` gained
`stockQtyMilli` and `avgCostPaisa`. Every service function takes the caller's Prisma `tx`.

- **Posting engine:** `postVoucher()` is the only voucher write path (balanced lines, dual
  dates, per-type/FY numbering, audit). `reverseVoucher()` swaps debit and credit lines,
  posts a `REVERSAL` voucher, marks the original `REVERSED` and links `reversedById`; double
  reversal and reversing a reversal are rejected. The UI uses `reversePostedVoucher()` in
  `src/lib/reversal-service.ts`, which also fixes stock, WAC and the till (see §11).
- **Weighted average cost:** `qtyValuePaisa()` and `nextWeightedAverage()` use integer
  BigInt math with round-half-up. A purchase updates stock and average cost line by line;
  a sale values COGS at the current average cost and decrements retail stock.
- **POS (cashier or admin):** services sell in whole quantities with no stock; only
  `RETAIL_PRODUCT` items keep stock and can be sold; salon consumables cannot be sold at
  the counter. Bill-level discount only. Payments are CASH, BANK (per bank/QR ledger) or
  CREDIT and must add up to the bill total exactly (no change/tendered handling). Credit
  needs a customer; a customer credit limit above 0 is enforced, 0 means no limit. Cash
  sales add a `CASH_SALE` till movement. An open till is required for every sale.
  Checkout redirects to `/receipt/<saleId>?print=1`.
- **Receipts:** `/receipt/[id]?size=80|a4&print=1` is outside the app shell and requires
  login. Default is 80mm thermal with `@page { size: 80mm 297mm; margin: 3mm }` (one item
  row per line: name and qty × rate under it, amount at right); A4 uses `size: A4` with
  12mm margins and a four-column item table. Shows shop profile, dual dates, items,
  payments with bank names, and the customer's remaining due from AR lines. The client
  toolbar can reprint and switch size.
- **Due collection:** `collectCustomerDue()` posts a `RECEIPT` voucher for a partial or
  full due. Cash needs an open till and adds a `DUE_COLLECTION` movement; bank needs an
  active bank account. Over-collection is rejected. `/dues` lists dues from AR lines.
- **Purchases:** `createPurchase()` takes a vendor, optional supplier bill no., purchase AD
  date, payment mode CREDIT / CASH / BANK, and product or consumable lines with quantity
  and unit cost. Credit credits Accounts Payable (vendor); cash needs an open till and adds
  a `CASH_OUT` movement; bank credits the bank ledger. `/purchases` lists bills,
  `/purchases/new` is the entry form.
- **Vendor payments:** `payVendor()` posts a `PAYMENT` voucher for a partial or full
  payable by bank or cash (cash adds `CASH_OUT`, needs open till). Over-payment is rejected.
- **Stock adjustments:** `adjustStock()` supports `WASTAGE`, `EXPIRED`, `INTERNAL_USE`,
  `OTHER`; value is quantity at weighted average cost, requires cost > 0, and rejects more
  than stock on hand or service items.
- **Inventory page:** stock on hand, average cost, stock value, low-stock alert against
  `reorderLevelMilli`, adjustment form   and recent adjustments.
- **Manual journals and expenses:** `/journals` (needs `finance.journals`; users without it are redirected to
  `/?denied=1`). `postManualVoucher()` in `src/lib/manual-voucher-service.ts` posts two kinds:
  `JOURNAL` (`JV-<bsYear>-NNNN`) for any balanced lines, and expense `PAYMENT`
  (`PAY-<bsYear>-NNNN`) which needs at least one debit line on an EXPENSE or COGS account.
  Every line has one account and either a debit or a credit amount; totals must be above zero
  and equal, and each line amount/total must fit the paisa Int limit. Optional party: a
  customer is tagged on the Accounts Receivable (1100) lines, a vendor on the Accounts
  Payable (2000) lines; both must be active and the voucher must contain a matching control
  account line. Cash in Till (1000) is not allowed here: till cash goes through the till
  screen so the drawer and ledger stay matched. Each post writes a `VOUCHER_POST` audit row;
  manual vouchers are reversible from `/reversals`. The screen has dynamic debit/credit lines,
  live debit/credit/difference totals, an optional party picker, a success banner with a link
  to view the voucher, and a latest-20 manual voucher list.
- **Credit and debit notes:** `/notes` (needs `finance.notes`; users without it are redirected to `/?denied=1`) posts `CREDIT_NOTE` (`CRN-<bsYear>-NNNN`) and `DEBIT_NOTE` (`DBN-<bsYear>-NNNN`) vouchers through `postManualVoucher()` for returns and adjustments. Both use balanced debit/credit lines (at least two lines, one side per line, total > 0, paisa Int limit), an optional party (customer → AR 1100 lines, vendor → AP 2000 lines; active; matching control line required), no cash-in-Till lines, and a `VOUCHER_POST` audit row. Notes do not change stock quantities: use Voucher Reversal for a full sale/purchase return or Stock & Inventory for quantity adjustments. The screen has the same dynamic line form (shared `VoucherEntryForm` client component with `/journals`), live balance totals, posted banner linking to `/reversals/[id]`, and a latest-20 notes list; notes are reversible.
- **Superseded by the follow-up pack:** VAT billing, partial returns, wallet, staff commission
  and stocktake are implemented (see §14 and §16). TDS calculation is still not included.

## 10. Phase 4 NFRS/NAS reports & backups

- **Report model:** every report is built as a `ReportDocument` (`src/lib/reports/types.ts`:
  title, subtitle, meta lines, and blocks of heading / lines / table / note). The HTML
  sheet, CSV export and PDF export all render the same document, so the figures never differ.
  Money is integer paisa; percentages use BigInt display math (`percentText`).
- **Periods:** `resolvePeriod()` reads `fy` (BS fiscal year like `2083/84`), `fy=all`
  (all time from 2000-01-01 AD to today), or a custom AD range (`fy=custom` plus `from` and
  `to`, or `from`+`to` alone). Invalid or reversed dates fall back to the current fiscal
  year. Default is the current BS fiscal year. Balance-type reports are cumulative as of the
  period end (`adDate <= to`); trading, P&L, cash flow and MIS use period movements. All
  posted voucher lines are included, so reversed originals and their reversals net to zero.
- **Balances:** `loadBalances()` returns opening, period and cumulative debit/credit nets
  for each ledger account (opening balance + lines before the period; groups excluded).
- **Reports** (`src/lib/reports/builders.ts`, registry slugs):
  - `day-book` — every voucher in the period with ledger lines, footer debit/credit totals.
  - `general-ledger` — one ledger account (`accountId`): opening balance, lines with running
    normal-side balance, closing balance. Default is the first account with postings.
  - `trial-balance` — closing debit/credit balances as of the period end with a balance check.
  - `trading-account` — sales accounts, less discount allowed (contra-revenue), net sales,
    COGS accounts, gross profit and GP margin.
  - `profit-loss` — trading summary, other income, operating expenses, net profit, margin.
  - `balance-sheet` — assets grouped current / non-current / contra, liabilities current /
    non-current, equity accounts plus unclosed profit/(loss) (income, COGS and expense
    accounts are not closed), balance check line and note.
  - `cash-flow` — direct method. Cash and bank accounts are those flagged isCash / isBank /
    isTill. Each voucher's net cash change is classified as investing (counter account is a
    non-current asset), financing (equity or non-current liability counter account) or
    operating (all other). Internal cash/bank transfers with zero net change are skipped.
    Opening cash+bank + net change = closing, checked against the ledgers.
  - `aging` — FIFO settlement per party from AR lines (account 1100, CUSTOMER) and AP lines
    (account 2000, VENDOR). Receipts and payments settle the oldest invoice first. Buckets
    0-30 / 31-60 / 61-90 / 90+ days from the invoice voucher date, as of the period end but
    never later than today (a current fiscal year ends in the future).
  - `mis` — key figures (bills, gross sales, discounts, net sales, ledger COGS, gross profit,
    other income, expenses, net profit, margins, average bill) matching the P&L; sales by BS
    day, payment mix from SalePayment, category split (service vs retail product revenue),
    top 10 items by revenue, and operating expense breakdown.
  - `payroll-register` — posted (not reversed) payroll runs for the period: run number, BS
    month, posting date, staff, basic, allowance, advance recovery, TDS, net salary,
    commission paid and totals.
  - `academy-fees` — fee collections (fee receipts, advance fees, applied advances, waivers,
    refunds) for the period, plus live outstanding student fees as of today.
- **Party statements:** `/statements/customers` and `/statements/vendors` (signed-in users)
  show one party's statement for a BS fiscal year, all time or a custom AD range. Customer
  entries are voucher lines on Accounts Receivable (1100) tagged to the customer; vendor
  entries are lines on Accounts Payable (2000) tagged to the vendor. The sheet shows the
  opening balance (tagged lines before the period), every period entry with debit, credit
  and running balance, and the closing balance. Customer balance is debit-positive (due);
  vendor balance is credit-positive (payable). The party picker defaults to the first party
  with sub-ledger activity, and inactive parties with history stay selectable. Reversed
  vouchers and their reversals are both listed and net to zero. The screens reuse
  `ReportSheet` and the party-aware `PeriodFilter`.
- **Export:** `/api/reports/[slug]/export?format=csv|pdf&fy|from|to[&accountId]` requires a
  signed-in user (401 text otherwise; `/api/` is exempt from the proxy redirect so route
  handlers return 401/403 themselves). CSV has a UTF-8 BOM and CRLF line endings. The PDF
  writer (`src/lib/reports/pdf.ts`) is dependency-free PDF 1.4 on A4 with built-in
  Helvetica, repeating table headers, page numbers and a valid xref table; non-ASCII
  characters are mapped to WinAnsi-safe text. The report page also has a Print button; the
  sheet uses `@page { size: A4; margin: 14mm }` in print.
- **Backup:** `src/lib/backup-service.ts` writes consistent snapshots with
  `VACUUM INTO 'backups/parlour-<nepal timestamp>.db'`, lists files, downloads
  (`/api/backups/[name]`, needs `admin.backup`, strict file-name check) and validates a candidate by
  opening it with a temporary Prisma client: SQLite header, `PRAGMA integrity_check` = ok,
  required tables present, then table counts.
- **Restore:** validates the backup, saves a safety copy `pre-restore-<nepal timestamp>.db`
  with VACUUM INTO, disconnects Prisma, removes the `-wal` / `-shm` / `-journal` sidecars,
  copies the backup over `prisma/parlour.db`, reconnects, re-applies
  `journal_mode = WAL`, `busy_timeout = 5000`, `synchronous = NORMAL` and writes a
  `BACKUP_RESTORE` audit entry. On error the safety copy is copied back. The Prisma client is
  a single `globalThis` singleton in every environment (Next can load the module in more than
  one server bundle) and sidecar deletion retries for a few seconds because Windows can keep
  the file handle briefly after disconnect. Uploads (max 50 MB)
  are stored in `backups/` as `uploaded-<timestamp>.db` and validated before restore;
  `next.config.ts` sets `experimental.serverActions.bodySizeLimit = "50mb"`.
- **Automatic backups at till close:** `createAutoBackup()` in `src/lib/backup-service.ts`
  runs in `closeTillAction` after the till-close transaction commits, outside the transaction,
  so a backup failure never rolls back the close. It writes
  `backups/auto-close-<nepal timestamp>.db` with `VACUUM INTO`, adds a `BACKUP_CREATE` audit
  row whose details start with `Automatic backup at till close:`, then rotates automatic
  backups only: the oldest `auto-close-*.db` files beyond `AUTO_BACKUP_KEEP` (10) are deleted
  and a `BACKUP_ROTATE` audit row names them. Manual (`parlour-*`), restore safety
  (`pre-restore-*`) and uploaded (`uploaded-*`) files are never removed. The till page shows
  a green banner with the backup file name and a reminder to copy it off the PC, or an amber
  warning (`autoBackup=fail`) when the backup did not run.
- **Dashboard backup status:** the dashboard reads `listBackups()` and `formatBackupAge()`
  and shows the newest backup file, its age ("just now", "5 minutes ago", "3 hours ago",
  "2 days ago") with Nepal time, a Recent / Older than 1 day / No backup yet badge (stale
  after 24 hours), the automatic keep count, and a "Copy backups off this PC" reminder card
  (admins get a link to `/settings`; cashiers see a note to ask an admin). The Settings
  backup panel repeats the USB copy reminder and explains the automatic rotation.
- **Settings & Backup UI:** `/settings` opens with any admin permission (`SETTINGS_AREA_PERMISSIONS`)
  and shows only the sections the user can use. The Backup & Restore section needs
  `admin.backup`; create backup, list with Download and Restore (with confirm), and upload &
  restore. `/backups` is gitignored.
- **Not included:** VAT/TDS calculation, closing entries (profit is shown as unclosed
  earnings on the balance sheet) and indirect-method cash flow.

## 11. Voucher reversal

- **Screen:** `/reversals` (needs `finance.reversals`; users without it are redirected to `/?denied=1`) lists the
  latest 100 vouchers with a search box (voucher no. or narration) and status badges
  (Posted, Reversed, Reversal). `/reversals/[id]` shows the voucher, its ledger lines with
  party names, the linked reversal or original, and the reversal form (reversal AD date
  defaulting to today, optional reason, confirm dialog). Server action
  `reverseVoucherAction` requires `finance.reversals`.
- **Engine:** `reversePostedVoucher()` (`src/lib/reversal-service.ts`) runs in one
  transaction. It calls `reverseVoucher()` to swap every debit and credit into a REVERSAL
  voucher, mark the original REVERSED and write the `VOUCHER_REVERSE` audit entry. The
  narration is `Reversal of <voucherNo>`, plus ` - <reason>` when a reason is given.
- **Side effects:** sale reversal puts retail product quantities back into stock and adds a
  `REFUND` till movement for the cash part; purchase reversal takes the purchased quantity
  out of stock (rejected when stock on hand is lower), restates the weighted average cost
  with round-half-up BigInt math (0 when stock reaches 0) and adds a `CASH_IN` till
  movement for a cash purchase; stock adjustment reversal puts the quantity back. Till
  movements are posted to the currently OPEN session, so a voucher that moved cash needs an
  open till. Vouchers with no till movement reverse without one.
- **Guards:** double reversal, reversing a reversal, and reversing a `TILL_CLOSE` voucher
  are rejected. The only change to a posted voucher is its `REVERSED` status and link.
- **Reports:** all posted voucher lines stay in reports, so the original and the reversal
  both appear and net to zero. Day book adds a Status column (Posted / Reversed / Reversal);
  general ledger shows `Sales (reversed)` and `Reversal` in the Type column; cash flow adds
  `(reversed)` / `(reversal)` to the voucher number; their notes say reversals are both
  listed and net to zero. MIS excludes reversed bills. The receipt prints a REVERSED banner
  with the reversal voucher number; sales, purchases and due receipt lists show a Reversed
  badge. `scripts/verify-reversal.ts` checks the side effects, guards and reports inside a
  rolled-back transaction.

## 12. Admin security, shop settings & audit log

- **Settings screen:** `/settings` opens with any admin permission (`requireAnyPermission(SETTINGS_AREA_PERMISSIONS)`)
  and shows only the sections the user can use: Backup & Restore (`admin.backup`), Company
  Profile (`admin.company`), Users & access (`admin.users`), Practice / demo data (`admin.demo`),
  Opening Balances & Setup (`admin.setup`) and Audit Log (`admin.audit`). Other admin pages keep
  their own guard (`admin.roles`, `admin.bs_calendar`, `admin.fiscal_years`). The screen has the
  shop profile form, a "Change my PIN" card, a users table (role with inline role change,
  active/disabled, Enable/Disable, inline Reset PIN, Permissions link) and an "Add user" form,
  plus the database backup panel. Services live in `src/lib/security-service.ts`
  (`updateShopProfile`, `createUser`, `setUserActive`, `changeOwnPin`, `resetUserPin`); every
  function takes the caller's `tx` and writes an audit row. Server actions in
  `src/app/(app)/settings/security-actions.ts` require `admin.users` (Change my PIN needs any
  Settings-area permission), call the service in one transaction, revalidate and redirect with
  `?saved=...`.
- **Users vs staff:** login accounts are the `User` table (username, PIN hash, role, active),
  managed at Settings → Users & access with `admin.users`. Role permissions are `RolePermission`
  rows plus defaults in `src/lib/permissions.ts`; per-user exceptions are `UserPermission` rows
  edited at `/settings/users/[id]`. `Staff` (`/masters/staff`, `staff.manage`) is a separate
  table for commission, payroll and advances; it gives no login and no permissions.
- **Rules:** shop name is required (max 120); address max 200, phone max 30, PAN/VAT max 30.
  Username is lowercased and must match `^[a-z0-9][a-z0-9._-]{1,29}$`; full name max 80; role
  one of ADMIN, MANAGER, SUPERVISOR or CASHIER; PIN 4 to 8 digits with confirmation. An admin
  cannot disable their own account, reset their own PIN or change their own role. A role change
  bumps `sessionVersion` and the last active Admin cannot be demoted (use Change my PIN for
  your own PIN, which needs the current PIN and rejects the same PIN). PIN reset for another user clears any wrong-PIN block. Disabled users keep
  their vouchers and audit history and disappear from the login screen. PIN hashes use
  bcrypt; PIN values are never written to the audit log.
- **Login screen:** `src/app/login/page.tsx` passes active users (admins first, then by
  username) to `LoginForm`, so new users appear and disabled users disappear. The static
  default-PIN hint was removed. Audit actions: `COMPANY_UPDATE`, `USER_CREATE`,
  `USER_DISABLE`, `USER_ENABLE`, `USER_ROLE_UPDATE`, `USER_PIN_CHANGE`, `USER_PIN_RESET`,
  `ROLE_PERMISSIONS_UPDATE`. `src/proxy.ts` no
  longer redirects `/login` to `/` when a cookie token is present: the login page itself
  redirects an active signed-in user, so a disabled user with an old valid token is sent by
  `requireUser()` to `/login` without a redirect loop.
- **Wrong sign-in block:** `src/lib/auth/throttle.ts` counts `LOGIN_FAILED` audit rows per user
  (PIN, password and passkey failures). Five failures inside 15 minutes block that user for 15
  minutes (`getLoginBlock` reads the last 5 failures and the latest clearing event: a successful
  `LOGIN`, own `USER_PIN_CHANGE`, or a `USER_PIN_RESET` whose `entityId` is the user). While
  blocked, login and passkey sign-in return `Too many wrong sign-in attempts. Try again in N
  minute(s).` and write no new audit row. A password try on an account with no password gives a
  hint and writes no failure row. The helper `loginBlockStatus()` is pure and covered by
  `scripts/verify-security.ts`.
- **Wrong approval PIN block:** `src/lib/auth/throttle.ts` counts `DISCOUNT_APPROVAL_FAILED`
  audit rows whose details start with `Wrong PIN` (never the PIN itself). Five failures in 15
  minutes block that approver for 15 minutes; blocked tries return `Too many wrong approval PIN
  attempts. Try again in N minute(s).` and write one failure row, and permission errors do not
  extend the block. A successful `DISCOUNT_APPROVAL`, `LOGIN`, PIN change or PIN reset clears it.
  `approvalBlockStatus()` is pure; `getDiscountApprovalBlock()` reads rows; both are covered by
  `scripts/verify-security.ts`.
- **Audit log viewer:** `/settings/audit` (needs `admin.audit`) lists the latest 200 `AuditLog` rows
  newest first with Nepal time (`formatNepalDateTime` in `src/lib/dates.ts`), user, action,
  entity and details. `?q=` searches action, entity, details, user name and username.
- **Shop profile:** saved details show in the app header (layout revalidated after save),
  receipts and reports.

## 13. PWA notes

- The service worker registers only in a secure context (HTTPS or `http://localhost`).
  Browsers block service workers and "Install app" on plain `http://<lan-ip>` addresses.
  On a LAN IP over HTTP the app still works while the PC is reachable. For install and
  offline shell on other devices, serve the app over HTTPS on the LAN with
  `scripts/https-proxy.mjs` (steps in `LAN_HTTPS.md`). Passkeys also need an HTTPS site name
  (a domain name, not an IP address); browsers reject IP addresses as WebAuthn RP IDs.
- Bump `CACHE_VERSION` in `public/sw.js` when shell files change.

## 14. Phase Status

- [x] **Phase 1 — Foundation, COA & PWA** (done)
  Next.js 16 + TS + Tailwind, Prisma SQLite with WAL, dual AD/BS helper, NFRS COA seeder,
  local PIN login with ADMIN/CASHIER roles, protected app shell, dashboard, COA viewer,
  PWA manifest + service worker + offline page + icons, `npm run check`.
- [x] **Phase 2 — Masters & Till Management** (done)
  COA add/edit UI with locked system accounts, bank accounts with auto ledger under 1020,
  customer and vendor directories, item masters (SERVICE / RETAIL_PRODUCT /
  SALON_CONSUMABLE), till open with denomination counter, cash in/out posting vouchers,
  close with expected/actual/over-short and TILL_CLOSE voucher, `scripts/verify-phase2.ts`.
- [x] **Phase 3 — POS Billing, Purchases & Double-Entry Engine** (done)
  Atomic posting engine with voucher numbering and reversal, POS billing with cash, bank/QR,
  credit and split payments, 80mm thermal and A4 receipt print views, customer due
  collection, purchase entry with weighted average cost, vendor payment vouchers, stock
  adjustments and inventory view, `scripts/verify-phase3.ts`.
- [x] **Phase 4 — NFRS/NAS Reports & Backups** (done)
  Day book, general ledger, stock ledger, trial balance, trading account, P&L, balance sheet, cash flow,
  aging and MIS reports from one ReportDocument model, BS fiscal year / all-time / custom AD
  period filter, CSV and dependency-free PDF export plus A4 print sheet, SQLite backup with
  VACUUM INTO, download, validated restore from a listed file or upload with a safety copy,
  permission-gated Settings & Backup page (`admin.backup`), `scripts/verify-phase4.ts`.
- [x] **Voucher reversal** (done)
  Voucher Reversal screen (`finance.reversals`, list with search + voucher detail), `reversePostedVoucher`
  with stock, weighted average cost and till corrections, `REVERSAL` voucher linked to the
  original, report status columns/markers (day book, general ledger, cash flow, MIS, receipt
  banner, list badges), `scripts/verify-reversal.ts`.
- [x] **Admin security & shop settings** (done)
  Shop profile form (name, address, phone, PAN, VAT), add user, disable/enable user, change own
  PIN, admin PIN reset, dynamic login user list, wrong-PIN lockout (5 failures in 15 minutes
  block for 15 minutes, cleared by sign-in or PIN reset), audit log viewer with search, and
  `scripts/verify-security.ts` in `npm run check`.
- [x] **Automatic backups at till close** (done)
  `createAutoBackup` after each till close with rotation (newest 10 `auto-close-*.db` kept;
  manual, safety and uploaded backups untouched), `BACKUP_CREATE`/`BACKUP_ROTATE` audit rows,
  till page backup banner or failure warning, dashboard card with last-backup age, staleness
  badge and off-PC copy reminder, settings backup panel reminder, `scripts/verify-auto-backup.ts`
  in `npm run check`.
- [x] **Till opening float and closing cash handover in the ledger** (done)
  Migration `till_float_handover` adds opening/handover account and voucher links to
  `TillSession`. `openTill` posts the opening float from a chosen source account
  (Dr Cash in Till / Cr source; CONTRA for cash/bank, RECEIPT otherwise), and `closeTill` posts
  over/short first, then hands the counted cash to a chosen destination account
  (Dr destination / Cr Cash in Till; CONTRA for cash/bank, PAYMENT otherwise). Source and
  destination pickers on the till forms (default 1010 Petty Cash), source/destination and
  voucher numbers shown on the till page, legacy open sessions get their opening voucher at
  close, till opening/handover/close vouchers are locked from reversal, and
  `scripts/verify-till-ledger.ts` covers validation, vouchers, legacy fallback, cash flow
  agreement and reversal locks (added to `npm run check`).
- [x] **Manual journal and expense voucher screen** (done)
  `/journals` screen (`finance.journals`) and `postManualVoucher()` service for balanced manual
  `JOURNAL` (JV) and expense `PAYMENT` (PAY) vouchers with dynamic debit/credit lines, live
  balance totals, optional customer/vendor party linked to AR 1100 / AP 2000 lines,
  expense-account and Cash-in-Till guards, `VOUCHER_POST` audit, recent manual vouchers list
  with links to view/reverse, sidebar link, and `scripts/verify-manual-voucher.ts` (40 checks)
  in `npm run check`.
- [x] **Credit and debit notes** (done)
  `/notes` screen (`finance.notes`) and `postManualVoucher()` support for `CREDIT_NOTE` (CRN) and
  `DEBIT_NOTE` (DBN) balanced vouchers for returns and adjustments, optional customer/vendor
  party linked to AR 1100 / AP 2000 lines, Cash-in-Till guard, `VOUCHER_POST` audit, recent
  notes list with view/reverse links, shared `VoucherEntryForm` and
  `parseManualVoucherForm`, sidebar "Credit & Debit Notes" link, and
  `scripts/verify-credit-debit-notes.ts` (30 checks) in `npm run check`.
- [x] **Customer and vendor statements** (done)
  `/statements/customers` and `/statements/vendors` screens show opening balance, sub-ledger
  entries with running balance and closing balance from AR 1100 / AP 2000 party-tagged lines
  for a chosen period, with a party picker, sidebar links, and
  `scripts/verify-party-statements.ts` (28 checks) in `npm run check`.
- [x] **Follow-up pack** (done)
  Migration `followup_pack` (SalesReturn/SalesReturnLine, PurchaseReturn/PurchaseReturnLine,
  CustomerWallet/WalletTransaction, Staff, Appointment, Stocktake/StocktakeLine, ItemBatch,
  FiscalYearClose, BackupConfig, VAT fields on Sale/Purchase, line discount/staff/commission
  on SaleItem, batch/expiry on PurchaseLine). Partial sales and purchase returns (`/returns` and
  `/returns/purchases`, SRN/PRN), VAT billing (`vatEnabled`/`vatRatePercent`, VAT Summary report, Tax Invoice
  receipt), year-end close and fiscal year lock (`/settings/year-end`, CLS), opening balances
  and CSV import (`/settings/setup`), customer wallet (`/wallet`, WALLET payment), staff and
  commission (`/masters/staff`, 2150 Staff Commission Payable, Staff Commission report),
  appointments with overlap block (`/appointments`), stocktake (`/inventory/stocktake`), expiry
  batches and FIFO (`/inventory/expiry`), owner dashboard (`/`), idle lock, discount approval
  for cashier discounts, per-line discounts and staff on POS lines, daily backups with a
  second-copy folder and backup warnings, LAN HTTPS guide (`LAN_HTTPS.md`) and proxy
  (`scripts/https-proxy.mjs`), `scripts/verify-followups.ts` in `npm run check`. TDS is not
  calculated; batches are not restored on sale reversal or return (stock value stays exact).
- [x] **Service consumable tracking** (done)
  Migration `service_consumables` adds `ServiceConsumable`, `SaleConsumable` and
  `SalesReturnConsumable`. Salon consumable items require base units (ml, g or pcs) in the
  item form, server validation, purchase entry, opening stock and CSV import, and their unit is
  locked once stock exists. Service items link their usual consumables and hint amounts in
  Items & Services (`src/lib/service-consumables.ts`, audited as `SERVICE_CONSUMABLE_UPDATE`).
  POS service lines start with no consumables: staff search consumable items by name, SKU or
  barcode and pick the ones used (any number per service line), then enter actual used
  quantities; linked consumables show first with their default quantity as a hint. Before
  checkout a soft, non-blocking check lists services whose usual consumables are linked but
  none are added (one-tap buttons add each usual item at its default amount) and added
  consumables with a blank amount (usual ones get a button to fill the usual amount). Stock is
  checked across the whole bill and blank/zero means not used.
  `createSale` posts Dr 5100 / Cr 1210 at weighted average cost, snapshots usage, deducts stock
  and FIFO batches, includes consumable cost in `Sale.costTotalPaisa`, and leaves service
  revenue/VAT/commission unchanged. `createSalesReturn` restores the proportional share of
  recorded usage (cumulative across partial returns, exact on full return) at recorded cost
  with Dr 1210 / Cr 5100 and confirms it on the return form. Reversing a sale or sales return
  restores or removes the matching consumable stock and cost. `scripts/verify-consumables.ts`
  (40 checks) is in `npm run check`.
- [x] **Practice / demo data reset** (done)
  `src/lib/demo-data.ts` has `clearPracticeData` (deletes all business records and audit
  history in dependency order, keeps users, shop profile, backup settings and system accounts,
  removes non-system accounts and resets system opening balances), `seedDemoData` (refuses a
  non-empty database and loads the demo items, service links, customer, vendor, staff,
  purchase and open till) and `resetDemoData` (clear then seed in one transaction). Admin
  Settings page has a "Practice / demo data" card with Reset demo data and Clear practice data
  buttons (`demo-panel.tsx`, `demo-actions.ts`), each asks for confirmation and saves a safety
  backup first. CLI: `npm run demo:reset` and `npm run demo:clear` (`scripts/demo.ts`), also
  with a safety backup first. Audit actions: `DEMO_CLEAR`, `DEMO_SEED`, `DEMO_RESET`.
  `scripts/verify-demo-reset.ts` (22 checks) is in `npm run check`.
- [x] **Feature pack: credit terms, categories, price history, QR settlements, VAT tracker,
  password & passkey login** (done)
  Migration `feature_pack`. Customer/Vendor `creditDays`; due date snapshotted on credit sales
  and credit purchases (`Sale.dueDate/dueBsDate`, `Purchase.dueDate/dueBsDate`); Dues page and
  Aging report show overdue bills (`src/lib/credit.ts`, `src/lib/due-bills.ts`), and Aging
  overdue days use the report as-of date. Item categories (`Category`, `/masters/categories`,
  item form category select, Quick pick category filter, MIS sales by category with
  Services/Retail products fallback). Item price history (`ItemPriceHistory`, written when sale
  price or purchase cost changes, shown on the item edit page). QR provider, transaction id and
  fee on bank payments (`SalePayment.provider/providerTxnId/feePaisa`; bank debited net, fee to
  6050); `/settlements` page shows pending QR collections from sales and due receipts paid into
  `QR_SETTLEMENT` accounts, grouped by account, collection BS date and provider, and records
  settlements (`PaymentSettlement`, `SET-<year>-NNNN`). Each settlement posts a balanced JOURNAL
  voucher (Dr destination bank net, Dr 6050 Bank Charges for any new fee, Cr QR settlement
  ledger), stores source/destination accounts and voucher link, and links the settled
  `SalePayment` and `DueReceipt` rows (migration `qr_settlement_voucher`); its Use button fills
  the form from a pending group and reloads when that row is already in the URL; Clear resets the
  controlled fields and a save redirect remounts the empty form. `/vat-returns` admin page (`VatReturn`, BS month key, live figures, draft
  snapshot, filed lock with IRD acknowledgement number, credit carried forward from the previous
  BS month only, with an amber warning when that month has no saved return or is still a draft).
  Login supports PIN, password and passkey: `User.passwordHash` (bcrypt; raw spaces kept,
  8-72 bytes), `PasskeyCredential`, local WebAuthn in `src/lib/auth/webauthn.ts` (ES256, DER
  signatures, "none" attestation, trimmed CBOR decoder, HMAC challenge cookie), passkey routes
  under `/api/auth/passkey/`, `/account` page for own PIN, password and passkeys. Passkeys need
  a WebAuthn RP ID that is a domain name: Chrome rejects an IP address with `SecurityError`.
  `passkeyContext` derives the RP ID from the request host; the passkey routes reject IP
  literal hosts with `PASSKEY_IP_ERROR` (`isPasskeyRpId` in `src/lib/auth/webauthn.ts`), and
  `src/lib/passkey-client.ts` reports `passkeySupport()` as ready, insecure, ip or
  unsupported so the login and account pages disable the buttons and show a clear note.
  `LAN_HTTPS.md` gives the shop PC a name (for example `parlour.local`) in router DNS or a
  hosts file and includes it in the certificate; the HTTPS address for passkeys is
  `https://parlour.local:3443`. Password tries on accounts without a password give a hint and
  do not count toward lockout. Settlements and VAT use the shared date helpers (`parseAdDate`,
  `formatAdDate`, `nepalToday`).   `scripts/verify-features.ts` (95 checks) is in `npm run check`.
  Bumped `public/sw.js` cache to v9.
- [x] **Payroll, academy and fee accounting (phases 1–3)** (done)
  Migration `payroll_academy` adds `Staff.payType/monthlySalaryPaisa/payDay/joinAdDate/joinBsDate/staffCode`,
  `StaffSalaryRevision`, `StaffAdvance`, `StaffAdvanceRepayment`, `StaffPayment`, `PayrollRun`,
  `PayrollLine`, `Course`, `Batch`, `Student`, `Enrollment`, `StudentFeeReceipt`, `FeeAdjustment`,
  and the six system accounts 1150, 1300, 2160, 2170, 4210, 4400. Payroll: staff pay basis
  (COMMISSION / SALARY / SALARY_COMMISSION), effective-dated salary revisions, monthly payroll run
  by BS month with editable basic salary for unpaid days, allowance/bonus, advance recovery and
  optional TDS (duplicate month blocked until the run voucher is reversed), payslip page,
  salary and commission payments (cash or bank, overpayment blocked), staff advances and
  repayments, staff account page, Payroll Register report. Academy: courses, batches with capacity
  and status, student profiles with guardian details, admission invoice at enrollment (discount
  posted to 4210), duplicate active admission and capacity checks, fee receipts, advance fees,
  manual advance application, waivers, refunds, enrollment status change (drop needs zero due),
  fee receipt print page, Academy Fees report. Commission credit at sales is now one 2150 line
  per staff (party type STAFF), and payroll/student controls use tagged sub-ledger balances.
  Reversing an admission invoice is blocked; reversed fee receipts and adjustments are excluded
  from student due and paid figures. Roles use permissions: Payroll Runs, Staff Payments, Staff
  Advances, Courses & Batches, Students, Fees & Dues and Fee Adjustments. Sidebar
  has new Payroll and Academy groups; `clearPracticeData` removes the new tables;
  `scripts/verify-payroll.ts` (41 checks) and `scripts/verify-academy.ts` (39 checks) are in
  `npm run check`; report registry count is now 13; `public/sw.js` cache is v10.
- [x] **BS calendar beyond 2090** (done)
  Migration `bs_calendar` adds `BsCalendarYear` (year, Baisakh 1 AD, 12 month day counts,
  source). `src/lib/bs-calendar.ts` converts AD <-> BS from the bundled baseline (BS
  2000-2090, `bs-calendar-seed.ts`) merged with database rows; `dates.ts` uses it instead
  of the npm package, and dates outside the calendar fail with a clear message that names
  Settings → BS Calendar. `getCurrentUser` loads the cache once per process; backup
  restore refreshes it. Admin screen `/settings/bs-calendar`: status card, add next BS year
  form with live preview, CSV/JSON file import with preview and Apply, optional "Check for
  update" button that reads `data/bs-calendar.json` (fixed GitHub raw URL, offline-safe
  message) and the year table. The table shows the latest 10 years by default with a
  "Show all N years" toggle. Every year row has an Edit button (`editBsCalendarYear`,
  `BS_CALENDAR_YEAR_EDIT` audit): month day counts and start date can be corrected for
  added years and bundled years (bundled edits save an override row with source "edited").
  The calendar must stay continuous: Baisakh 1 follows the day after the previous year
  ends, and when a later year exists the month days must keep that later year's start date
  unchanged (only the last year can change its 365/366 length). Each saved year writes a
  `BS_CALENDAR_YEAR_ADD` audit row. Seed inserts the 91 baseline years;
  `scripts/verify-bs-calendar.ts` (73 checks, including full BS 2000-2090 parity with
  `nepali-date-converter`) is in `npm run check`; `public/sw.js` cache is v12.
- [x] **Dual-date snapshots for remaining business dates** (done)
  Migration `dual_date_snapshots` adds BS snapshot columns for the last business dates that
  had AD only: `PurchaseLine.expiryBsDate`, `ItemBatch.expiryBsDate`,
  `FiscalYearClose.fromBs/toBs/closedBsDate`, `VatReturn.filedOnBsDate` and
  `ItemPriceHistory.changedBsDate`. `src/lib/dates.ts` adds the server write guards
  `requireDualDate` (required date -> stored AD date, BS date, fiscal year) and
  `optionalDualDate` (optional date -> AD / BS pair, both null when empty), plus
  `isDualDatePairValid` for checks; dates outside the BS calendar are rejected. All write
  paths use the guards: purchase lines and batches (`batches.ts`, `purchases-service.ts`),
  fiscal year close (`fiscal-year.ts`), VAT filing (`vat-return-service.ts`) and item price
  history (new `item-price-history.ts`). Screens show both dates from the stored snapshot:
  Expiry & Batches, Year-end Close (period BS range and BS close date), VAT Returns (filed
  date) and item price history. `npm run db:backfill-dates` (`scripts/backfill-dual-dates.ts`
  + `src/lib/dual-date-backfill.ts`) fills snapshots on existing rows from the BS calendar
  and is safe to run again. `scripts/verify-dual-date.ts` (48 checks) covers the guards,
  schema/gap scans, write paths and backfill, and is in `npm run check`; `public/sw.js`
  cache is v13.
- [x] **Stock ledger foundation** (done)
  Migration `stock_ledger` adds `Item.stockValuePaisa` (integer book value) and the
  `StockMovement` table (signed quantity and value, category RECEIVED / DELIVERED / DAMAGED,
  movement type, WAC after, AD/BS date snapshots, voucher and source links, user and note).
  One shared `applyStockMovement()` in `src/lib/stock-ledger.ts` updates item quantity, stock
  value and WAC and writes the movement row; opening balances, purchases, sales, sales/purchase
  returns, stock adjustments, stocktakes and voucher reversals all use it. Partial stock issue
  values at WAC; a full issue removes the exact remaining book value, so zero stock leaves zero
  value. Existing stock gets a cutover opening row through `postStockLedgerOpeningEntries()`
  and `npm run db:backfill-stock` (idempotent; no quantity/value change, audit
  `STOCK_LEDGER_OPEN`). New accounting report `stock-ledger` (Stock Ledger) shows Product SKU &
  Name, Unit Cost, Opening Qty, Opening Value, Received Qty, Received Value, Delivered Qty,
  Delivered Value, Damaged Qty, Closing Qty, WAC Rate and Closing Value (NPR), with totals and
  an accounting tie table against Inventory - Retail Stock (1200) and Inventory - Salon
  Consumables (1210) including the difference. Fixed `loadBalances()` so pre-period lines are
  not counted twice in the closing balance. Inventory page shows tracked book value; demo
  reset clears movements. SKU and batch behavior are unchanged. Added
  `scripts/verify-stock-ledger.ts` (35 checks) to `npm run check`; report count is 17;
  `public/sw.js` cache is v16.
- [x] **SKU and batch/expiry tracking** (done)
  `src/lib/sku.ts` normalises SKUs to upper case, checks case-insensitive uniqueness and
  generates blank SKUs by item kind (`SRV-`, `PRD-`, `CON-`). Item save, item CSV import and
  `npm run db:backfill-sku` use it; item forms and item pickers (purchase, stocktake, expiry,
  inventory adjustment, opening balances) show SKU. Opening stock accepts optional batch number
  and expiry per line. Migration `sku_batch_tracking` adds `StockBatchMovement` linking stock
  ledger movements to batches. Purchases and opening stock link new batches; sales, FIFO
  adjustments, stocktakes and purchase returns link consumed batches; sales returns restore the
  batches the sale consumed; reversals restore or remove the same batches. Expiry write-off
  now takes the chosen batch only (not FIFO), and manual batch add cannot exceed unbatched stock.
  Added `scripts/verify-sku-batches.ts` to `npm run check`; `public/sw.js` cache is v17.
- [x] **SKU/batch follow-ups** (done)
  POS blocks a sale when FIFO would use an expired batch and shows batch/expiry lines in the cart.
  Stocktake and adjustments are batch-aware (count a batch, unbatched stock or the whole item).
  Purchase returns take stock from the original purchase line's batch and store a supplier claim
  reason. Sales returns choose restock, hold aside or write off; only restock returns add stock
  back. Items can require batch/expiry, suggest expiry from shelf life, keep old SKU history for
  search and store supplier item codes. Home shows an expiry and missing-batch worklist.
  New reports: Expiry & Unbatched Stock (with unbatched stock report), Batch Traceability
  (purchase to sale, customer, return and reversal) and Batch Profit & Expiry Loss (17 reports
  total). New `/inventory/labels` prints shelf labels, item labels and batch tags with Code 39
  SVG barcodes (no new dependency). Added `scripts/verify-batch-followups.ts` to
  `npm run check`; `public/sw.js` cache is v18.
- [x] **Searchable pickers and register pagination** (done)
  New `SearchableSelect` combobox component with search, keyboard navigation and clear support.
  New `Pagination` component and `src/lib/pagination.ts` helpers use `?page=` and keep the other
  query values. Purchase form now has a searchable vendor picker, barcode/SKU scan bar with
  item search and quick add, compact items table with line totals, and a larger 1000-character
  remarks field; batch, expiry, shelf-life suggestion and supplier item code behavior stay
  active. Searchable pickers now cover customers, students, products, staff, vendors, banks,
  accounts, categories, batches and month filters across the app. Transaction registers have
  server-side pagination: sales, purchases, returns (separate page params), journals, notes,
  vendor payments, reversals (keeps search), wallet activity, dues receipts, inventory
  adjustments, payroll payments, payroll advances/repayments, settlements and academy fee
  receipts/adjustments. Pages past the last page redirect to the last page, and a purchase date
  change refreshes shelf-life expiry suggestions on item lines. Added
  `scripts/verify-pagination.ts` to `npm run check`. Purchase basket rows show only the item
  name; items are added only through the scan/type bar, and a wrong item is removed and added
  again. Basket rows wrap into cards on screens below 1280px so the product name and remove
  button stay visible without sideways scrolling. Purchases and sales lists use card rows below
  1280px so receipt and return buttons stay visible on phones. `public/sw.js` cache is v23.
- [x] **Company Profile & Setup and PAN/VAT billing type** (done)
  Admin `/settings/company` combines company identity, reporting calendar, contact and financial
  settings, logo presets/upload (client-side crop, resize and compress), live header badge and
  document preview. Migration `company_profile_setup` adds `billingType` (PAN/VAT), legal name,
  registration number, tagline, email, website, city, logo preset and logo data URL; existing VAT
  shops stay VAT. PAN means no output/input VAT, PAN Invoice and blocked VAT Returns; VAT uses the
  configured rate on sales and purchases, prints Tax Invoice and enables VAT Returns. Billing type
  drives POS, purchase entry, services, receipts, dashboard, VAT Summary and the VAT Return save
  guard; posted bills keep their VAT snapshots. Added `scripts/verify-company-setup.ts` to
  `npm run check`. `public/sw.js` cache is v24; docs updated.
- [x] **Report company letterhead in HTML, CSV and PDF** (done)
  Every report and customer/vendor statement now carries the saved company name, tagline,
  address, city, phone, email, website, PAN/VAT tax ID, registration number and uploaded logo.
  Shared `ReportCompany` letterhead feeds the on-screen `ReportSheet`, CSV header rows (logo shown
  as an uploaded marker) and PDF export (real logo image embedded as a PDF XObject; PNG is decoded
  and flattened to RGB, JPEG is embedded directly). Period basis lines stay in the report header.
  Extended `scripts/verify-company-setup.ts` to check all 17 reports, party statements and both
  export formats. `public/sw.js` cache is v25; docs updated.

- [x] **Audit hardening follow-ups (D1–D9)** (done)
  Restore now takes an exclusive maintenance lock, blocks new requests and Prisma work with
  503, drains in-flight database operations, and runs inside a bypass so backup swap is safe.
  Session tokens have a 15-minute idle window with sliding cookie refresh and a `sessionVersion`
  claim bumped on own PIN/password change, admin PIN reset and user disable; own security
  actions refresh the current cookie. Auth and passkey cookies set `Secure` only behind HTTPS
  (`X-Forwarded-Proto`), with localhost-only `dev:local` / `start:local` scripts documented in
  `LAN_HTTPS.md`. Bank type/deactivation guards protect QR settlement history and pending
  collections, passkey login options now respect the login throttle, return/appointment note
  limits are enforced in services and actions, and `src/app/error.tsx` gives a retry screen.
  Daily backup runs are single-flight. Added AuditLog/Voucher indexes and a faster raw-SQL
  `nextVoucherNo` (5-digit suffixes supported), capped report builder `findMany` queries at
  10,000 rows with a clear error, and added `scripts/verify-hardening.ts` to `npm run check`.
  Migration `20261231150000_session_and_query_indexes`; `public/sw.js` cache v38; docs updated.
- [x] **Split return screens, shared filter card and purchase return checks** (done)
  `/returns` now shows only Sales Return and `/returns/purchases` shows only Purchase Return,
  each with its own entry button, banner and pagination. The sidebar lists Sales Return under
  Billing & Customers and Purchase Return under Purchases & Stock (Buying). Purchase return
  entry links, back links and redirects go to `/returns/purchases`. Both registers use the
  shared `RegisterFilterCard` (`src/components/register-filter-card.tsx`) with validated GET
  filters: Sales Return searches SRN, bill, customer or note and filters by status, condition,
  refund mode and AD date range; Purchase Return searches PRN, purchase bill, vendor, claim
  reason or note and filters by status and AD date range. Filters survive pagination and have
  Clear links and filtered empty states. Purchase return stock deduction, weighted average
  restatement, vendor statement entry (PRN debit on Accounts Payable 2000) and payable
  reduction are checked in `scripts/verify-followups.ts`. No schema change.
  Bumped `public/sw.js` cache to v40; docs updated.
- [x] **BS date-wise, monthly and quarterly filters** (done)
- Added SQLite reference tables `BsDayRecord` (one row per BS day with AD date, weekday,
  fiscal year and quarter) and `BsMonth` (one row per BS month with start/end BS/AD dates,
  days and quarter), modelled on the reference `schema.sql` (no partitioning). Migration
  `20270101142131_bs_filter_support` creates both tables with their indexes. The tables rebuild
  from the BS calendar on seed, on calendar edits/refresh, and on first server load when stale
  (`src/lib/bs-reference-data.ts`, `prisma/seed.ts`, `src/lib/bs-calendar-server.ts`).
- `src/lib/register-filters.ts` adds shared BS filter parsing (`fromBs`, `toBs`, `bsMonth`
  `YYYY-MM`, `bsQuarter` `YYYY-Q1..Q4` with fiscal-year start; Q1 Shrawan–Asoj, Q2
  Kartik–Poush, Q3 Magh–Chaitra, Q4 Baisakh–Asar). Precedence is month > quarter > date range;
  an empty date key means all dates; filters resolve to existing indexed AD columns.
- Shared client `RegisterFilterCard` (search/select fields, BS date range with calendar picker,
  BS month and BS quarter selects, Query/Clear, Showing count) and `BsDateInput` now drive
  `/returns`, `/returns/purchases`, `/sales`, `/purchases`, `/reversals`, `/journals`, `/notes`,
  `/dues`, `/vendor-payments`, `/wallet`, `/settlements`, `/till`, `/payroll`,
  `/payroll/payments`, `/payroll/advances`, `/settings/audit`, `/academy/students`,
  `/academy/fees`, `/academy/courses`, `/inventory`, `/inventory/stocktake`,
  `/inventory/expiry`, `/appointments` and the `/masters/*` pages. Filters survive pagination.
- Report and party-statement period filters now accept BS month, BS quarter and BS date range
  (`src/lib/reports/period.ts`, `ReportDateControls`), and CSV/PDF export links keep the same
  period. The legacy AD `from`/`to` and fiscal-year links still work.
- Added `scripts/verify-register-filters.ts` to `npm run check` (filter precedence, ranges,
  options and reference row builder). Bumped `public/sw.js` cache to v41; docs updated.
- [x] **Fiscal year switcher, global search, dark mode and refresh** (done)
- Header has a fiscal year switcher saved in the `parlour-fiscal-year` cookie
  (`src/lib/fiscal-year.ts`, `src/lib/fiscal-year-actions.ts`). Changing it reopens the current
  page with clean filters. Register and report filters default to the selected fiscal year;
  a past year shows the full year, the current year shows up to today. BS Month lists show
  only the 12 months of the selected fiscal year and BS Quarter lists show only Q1-Q4.
  The VAT Return month list follows the same rule.
- Header has global search. `/search` searches sales, purchases, customers, vendors, items,
  students, staff, appointments and (for admins) vouchers.
- Added dark mode with a header toggle (`ThemeToggle`) and a no-flash startup script in the root
  layout. The choice is saved in `localStorage`; dark tokens and soft alert colors live in
  `src/app/globals.css`. The sign-in page also has the toggle.
- Added `RefreshButton` to the header, register filter cards and report toolbar. It reruns the
  server page with the current filters to recalculate figures.
- Extended `scripts/verify-register-filters.ts` with fiscal-year range, 12-month/4-quarter option
  and report period checks (46 checks). Bumped `public/sw.js` cache to v42; docs updated.
- [x] **Fiscal year master table and accounting link** (done)
- Added `FiscalYear` model and migration `20270101180000_fiscal_year_master`: name, BS start/end
  dates, AD start/end dates, status (OPEN/CLOSED), creator and timestamps. `Voucher.fiscalYearId`
  and `FiscalYearClose.fiscalYearId` link to it; existing vouchers and closes are backfilled from
  already-used fiscal years. New vouchers post only when a user-created open fiscal year covers
  the voucher date, and the voucher stores the linked row (`src/lib/fiscal-year-lookup.ts`).
- Admin screen `/settings/fiscal-years` (linked from Settings → Fiscal years) lists fiscal years
  and creates a new one only with standard BS dates: Shrawan 1 (`YYYY-04-01`) to the last day of
  Asar (`(YYYY+1)-03` from `bsMonthRange`), with the name `YYYY/YY`. The start date fills the name
  and end date. Non-standard dates, duplicates, overlaps and missing calendar years are rejected.
  Year-end close uses the row dates and marks the row CLOSED. Header, register, report and VAT
  fiscal year lists come from the table, not the calendar.
- Month option labels are month names only and quarter option labels are Q1-Q4 only; the selected
  fiscal year or period filter supplies the year. Register/report default ranges and report
  periods use the user-created row dates and name (row-name preference when a matching row
  exists). `scripts/verify-fiscal-year.ts` covers date validation, row links, row-based filters
  and periods, closed-year lock, edit/delete of empty fiscal years (blocked when the row has
  vouchers or a year-end close; `/settings/fiscal-years/[id]/edit` and the delete button on the
  list) and no-fiscal-year register/report/posting/demo behavior (28 checks in the `check`
  script on a clean database). Fresh install without a fiscal year shows a dashboard notice and
  Create fiscal year action; reports fall back to All time; demo seed/reset refuse with a clear
  message and roll back. `verify-party-statements.ts` creates the previous standard fiscal year
  row it posts into; `verify-followups.ts` preserves existing daily backups when testing backup
  rotation. `FiscalYearClose` close tests and follow-up checks cover outside-year rejection and
  voucher links (95 checks). Bumped `public/sw.js` to v43.

- [x] **Database index audit follow-ups** (done)
- Migration `20270102100000_index_audit_followups` adds `(adDate, createdAt)` indexes for the
  main registers (sales, purchases, receipts, vendor payments, returns, wallet, stock
  adjustments, stocktake, payroll, academy fees, vouchers) and replaces their single `adDate`
  indexes; adds `Voucher(bsFiscalYear, adDate)` for the legacy fiscal-year record check, plus
  `PaymentSettlement(adDate)`. Adds filtered foreign-key indexes for bank lookups:
  `SalePayment(bankAccountId, settlementId)`, `DueReceipt(bankAccountId, settlementId)` and
  `PaymentSettlement(bankAccountId)`. Removes three single-column indexes covered by
  composites: `Voucher.type`, `BsDayRecord.bsFiscalYear` and `BsMonth.bsFiscalYear`.
  `npm run check` now runs through `scripts/run-checks.ts` with a temporary
  `PARLOUR_BACKUP_DIR`, and the D9 daily-backup test uses its own temporary folder, so checks
  on a temporary database never write to or rotate the real `backups/` folder.
  `verify-hardening.ts` checks the new indexes and the removed redundant indexes (46 checks).
  No UI change; `public/sw.js` cache stays v44.

- [x] **Sidebar light regroup** (done)
- Regrouped `src/components/sidebar-nav.tsx` into Overview, Sales & Customers, Purchases &
  Stock, Finance & Accounts, Payroll & Staff, Academy, Reports & Tax, Master Data & Setup and
  Administration. Moved Chart of Accounts and Bank Accounts to Finance & Accounts, Staff & Pay
  to Payroll & Staff, VAT Returns to Reports & Tax, and added a direct Fiscal Years link under
  Administration. Kept collapse, expand/collapse all, menu search and active highlighting.
  Saved open-group state uses a new storage key (`parlour-pos:sidebar-groups-v2`) so old group
  ids reset once. Bumped `public/sw.js` cache to v45; docs updated.

- [x] **Role-aware sidebar links** (done)
- `SidebarNav` now takes the signed-in role's permission keys and hides links the role cannot
  open. Empty groups drop out. Collapse, expand/collapse all, menu search and active
  highlighting use only visible links, and collapse choices are stored per role. Bumped
  `public/sw.js` cache to v46; docs updated.

- [x] **Role & permission matrix — Cashier, Supervisor, Manager, Admin** (done)
- `src/lib/permissions.ts` defines the four roles and 8 groups with 46 permission keys, plus
  default grants: Admin 46 (locked), Manager 37 (all non-admin keys), Supervisor 28, Cashier
  15. Unknown role values normalize to Cashier. Defaults live in code. `admin.settings` is split
  into `admin.backup`, `admin.company`, `admin.users`, `admin.demo`, `admin.setup` and
  `admin.audit`; `SETTINGS_AREA_PERMISSIONS` holds all nine `admin.*` keys.
- `prisma/migrations/20270102120000_role_permissions` adds `RolePermission(role, permission,
  allowed, updatedAt)` with a composite primary key for saved overrides.
  `prisma/migrations/20270102130000_discount_approval_and_user_permissions` adds
  `UserPermission(userId, permission, allowed, updatedAt)` for per-user exceptions. `src/lib/
  permission-service.ts` merges role rows over defaults, then applies only the user rows that
  differ from the role (`getUserPermissions`, `userHasPermissionWithClient`,
  `userHasPermissionById`, `getUserPermissionOverrides`, `setUserPermissions`,
  `listUsersWithPermission`), always gives Admin all keys, ignores invalid keys, audits
  `ROLE_PERMISSIONS_UPDATE` and `USER_PERMISSIONS_UPDATE`, and falls back to defaults if a table
  is missing (`P2021`) so existing databases keep working before `npm run db:migrate`.
- `/settings/roles` (requires `admin.roles`) has the Roles & Permissions screen: role cards with
  allowed count, percentage and user count, search, module filter, collapsible module tables,
  per-role checkboxes, Enable all / Disable all and Reset to defaults. The screen also lists all
  users with role and status; users with `admin.users` can change a role inline, and the change
  returns to the roles screen and signs that user out. Each user row links to
  `/settings/users/[id]` (requires `admin.users`) to grant or block single operations for that
  user; only exceptions from the role are stored, so later role changes still flow through.
- Guards: pages, actions and API routes use `requirePermission(key)` or
  `requireAnyPermission(keys)`; the Settings page and its sidebar link use
  `SETTINGS_AREA_PERMISSIONS` and show only allowed sections. Backup download needs
  `admin.backup`, user access needs `admin.users`, company profile needs `admin.company`, demo
  data needs `admin.demo`, setup needs `admin.setup`, the audit log needs `admin.audit` and
  report export needs `reports.view`. Shared pages keep `requireUser()`.
  `scripts/permission-routes.ts` lists every page, layout, server action file and API route;
  `scripts/verify-route-guards.ts` fails when a protected path has no entry, a stale entry
  exists, a guard call is missing, or an exported server action or route handler has no guard.
  Settings user management has four role options and inline role change via `setUserRole`
  (`USER_ROLE_UPDATE`, session version bump, blocks self-change and demoting the last active
  Admin). Dashboard cards, worklists, quick actions, sidebar links and global search use the
  user's effective permissions.
- `sales.discount_approval` ("Discount Approval", Sales & Customers group) is action-level and
  granted by default to Admin, Manager and Supervisor, not Cashier; per-user exceptions can
  grant or block it for one user. POS shows the approver picker (active users whose effective
  permission includes Discount Approval) and PIN fields only when the cashier lacks it, and
  `createSale` checks the cashier's and approver's effective permissions inside its transaction
  with `userHasPermissionWithClient`. Manager and Supervisor can approve cashier discounts.
  Bumped `public/sw.js` cache to v47; docs updated.
- [x] **Discount follow-ups and per-user exceptions** (done)
  Migration `20270102130000_discount_approval_and_user_permissions` adds
  `Sale.discountApprovedById`, `CompanyProfile.discountApprovalThresholdPaisa` (paisa; 0 means
  every discount needs approval) and `UserPermission`. `createSale` applies the threshold to
  line and bill discounts, checks the cashier's effective permission, stores the approver on
  the sale, writes a `DISCOUNT_APPROVAL` audit row for the approver and records failed approval
  attempts as `DISCOUNT_APPROVAL_FAILED` audit rows (never the PIN). Five wrong approval PINs in
  15 minutes block that approver for 15 minutes; `postSale()` records failure rows outside the
  rolled-back transaction. Company Profile has a threshold field. The report registry has 18
  reports; `discounts` ("Discounts & Approvals") shows summary totals, discounts by Cashier,
  discounts by approver and discounted bills. Settings is split into six admin permissions,
  per-user exceptions have their own screen, the route guard list/check is in `npm run check`,
  old admin-access wording on screens and in README text is replaced by permission wording, and
  `public/sw.js` cache is v49; docs updated.

## 15. Change Log

- Phase 1: created project, Prisma schema (User, CompanyProfile, Account, Voucher, VoucherLine,
  AuditLog), WAL setup, date/money helpers, COA seed, PIN auth + proxy, dashboard + COA pages,
  PWA files, verification script.
- Phase 1 review: fixed login keypad digits submitting the form; showed entered PIN dots only;
  rejected impossible AD dates; rejected money with more than 2 decimals or above the paisa
  Int limit; simplified dualDate, fiscalYearRange, PWA register and service worker; removed
  unused helpers and the stub `@types/bcryptjs`; seeded PINs now use the shared hash helper
  and PIN format check.
- Phase 2: migration `phase2_masters_till` (BankAccount, Customer, Vendor, Item, TillSession,
  TillMovement), posting service with voucher numbering, till service and UI, master pages
  with add/edit forms, dashboard and sidebar updates, Phase 2 rollback verification script.
  Fixed a wrong-path write that overwrote `src/lib/dates.ts`; restored it before commit.
- Phase 3: migration `phase3_sales_purchases` (sales, payments, due receipts, purchases,
  vendor payments, stock adjustments; stock and WAC fields on Item), posting engine helpers
  (`inventory.ts`, `parties.ts`, `reverseVoucher`), sales/dues/purchases services, POS
  terminal, sales list, 80mm/A4 receipt with auto-print, dues, purchase entry, vendor
  payments and inventory pages, sidebar and dashboard updates, Phase 3 rollback
  verification script; `npm run check` now runs all three phase scripts.
- Phase 3 browser smoke test: fixed the 80mm receipt layout (item table columns collided;
  now item name with quantity × rate under it and the amount at the right) and the thermal
  page size (`size: 80mm auto` is invalid CSS and Chrome dropped it; now `size: 80mm 297mm`).
- Phase 4: report core (`src/lib/reports/`: types, period, balances, builders, CSV, PDF
  writer), backup/restore service (`src/lib/backup-service.ts`), report hub and viewer pages,
  report export API, Settings & Backup page with server actions and backup download API,
  sidebar and dashboard links, 50 MB server-action body limit, Phase 4 verification script
  (report totals, CSV/PDF structure, backup create/validate/restore round-trip, rollback
  safety); `npm run check` now runs all four phase scripts.
- Voucher reversal: `src/lib/reversal-service.ts` (`reversePostedVoucher`, `isReversibleVoucher`),
  `averageCostFromValue` helper, `/reversals` list, `/reversals/[id]` detail with reversal form
  and server action, sidebar link, report status markers (day book Status column, general
  ledger `(reversed)`, cash flow suffixes, MIS excludes reversed bills), REVERSED receipt
  banner and list badges, `scripts/verify-reversal.ts` added to `npm run check`.
- Admin security & shop settings: `src/lib/security-service.ts`, `src/lib/auth/throttle.ts`,
  login action block check, login page now lists active users from the DB (hardcoded buttons and
  default-PIN hint removed), settings page shop profile / Change my PIN / Users & access
  (add, enable/disable, reset PIN) with server actions and redirect banners, `/settings/audit`
  viewer with search, shared `formatNepalDateTime` date helper, `scripts/verify-security.ts`
  added to `npm run check`. Smoke test found and fixed a redirect loop for disabled users with
  an existing session: removed the proxy's `/login` → `/` redirect (the login page already
  redirects active users).
- Automatic backups at till close: `createAutoBackup` + `pruneAutoBackups` in
  `src/lib/backup-service.ts` (auto-close names, keep 10, rotation audit), `src/lib/backup-age.ts`,
  `closeTillAction` runs the backup after commit and redirects with `autoBackup=<name>|fail`,
  till page backup banner/warning, dashboard backup status card with age/badge/off-PC reminder
  and admin link, settings backup panel notes, `scripts/verify-auto-backup.ts` added to
  `npm run check`.
- Till opening float and closing cash handover: migration `till_float_handover` adds
  `openingAccountId`, `openingVoucherId`, `closingAccountId`, `handoverVoucherId` (unique) and
  relations on `TillSession`. `till-service.ts` validates the counterpart account, posts the
  opening float and handover vouchers, handles legacy open sessions at close, and records
  source/destination and voucher numbers in the TILL_OPEN/TILL_CLOSE audit details.
  `till/actions.ts`, `till/till-forms.tsx` (account pickers) and `till/page.tsx` updated;
  `reversal-service.ts` and the reversals list/detail pages lock all till vouchers;
  verify-phase2/3/4/reversal scripts updated; new `scripts/verify-till-ledger.ts` added to
  `npm run check`; README status updated.
- Manual journal and expense voucher screen: added `src/lib/manual-voucher-service.ts`
  (`postManualVoucher`, manual JOURNAL / expense PAYMENT rules, optional customer/vendor
  party on AR/AP lines, Cash-in-Till guard, `VOUCHER_POST` audit), permission-gated
  (`finance.journals`) `/journals` page with `createManualVoucherAction` and `JournalForm` (dynamic lines,
  debit/credit totals and balance badge, party picker, recent manual voucher list, posted
  banner), sidebar "Journal & Expense" link, `scripts/verify-manual-voucher.ts` added to
  `npm run check`, and README status updated.
- Credit and debit notes: extended `postManualVoucher()` and `ManualVoucherKind` with
  `CREDIT_NOTE` (CRN) and `DEBIT_NOTE` (DBN) balanced vouchers for returns and adjustments,
  keeping the optional party rule (customer on AR lines, vendor on AP lines), Cash-in-Till
  guard and `VOUCHER_POST` audit. Extracted the voucher entry form into the shared
  `src/components/voucher-entry-form.tsx` (used by `/journals` and the new `/notes` page) and
  shared action parsing into `src/lib/manual-voucher-input.ts`; removed the old
  journal-only form. Added permission-gated (`finance.notes`) `/notes` page with `createNoteAction`, recent notes list
  and posted banner, sidebar "Credit & Debit Notes" link, `scripts/verify-credit-debit-notes.ts`
  (30 checks) in `npm run check`, and updated README and agent docs.
- Customer and vendor statements: added `src/lib/reports/party-statements.ts`
  (`buildCustomerStatement`, `buildVendorStatement`, `defaultStatementPartyId`) with opening
  balance from tagged lines before the period, period entries with raw debit/credit and
  running normal-side balance, and closing balance. Added `/statements/customers` and
  `/statements/vendors` pages through the shared `PartyStatementView`, extended `PeriodFilter`
  with an optional party picker and `basePath`, added sidebar links, and added
  `scripts/verify-party-statements.ts` (28 checks) to `npm run check`; updated README and
  agent docs.
- Follow-up pack: one migration `followup_pack`; shared helpers `tax.ts`, `batches.ts`,
  `csv.ts`, `money.ts` percent helpers; services `returns-service.ts`, `wallet-service.ts`,
  `staff-service.ts`, `appointments-service.ts`, `stocktake-service.ts`, `opening-service.ts`,
  `setup-service.ts`, `accounting/fiscal-year.ts`; `post.ts` new prefixes and closed-FY guard;
  `reversal-service.ts` and `sales-service.ts`/`purchases-service.ts` updated for returns,
  wallet, commission, VAT, batches and discounts (discount approval now uses the
  `sales.discount_approval` role permission);
  `backup-service.ts` daily backup, second-copy mirror, `BackupConfig` and warnings; new UI for
  POS, returns, wallet, staff, appointments, stocktake, expiry, settings setup/year-end/backup
  panel, owner dashboard, idle lock and sidebar links; reports extended with VAT Summary and
  Staff Commission (11 reports); new `LAN_HTTPS.md` and `scripts/https-proxy.mjs`; new
  `scripts/verify-followups.ts` in `npm run check`; docs updated. Existing live database got
  account 2150 added from the seed (no seed rerun).
- Sidebar upgrade: grouped menu with sections (Chart of Accounts moved under Masters · Setup),
  menu search (`/` shortcut, multi-word match, highlighted labels, section captions), one-group
  and expand-all/collapse-all toggles saved in localStorage, default 288 px rail resizable by
  drag, double-click reset or arrow/Home/End keys (240-520 px, saved width), and the same
  controls in the mobile drawer with no resize handle. Bumped `public/sw.js` cache to v3.
- Service consumables: migration `service_consumables` (`ServiceConsumable`, `SaleConsumable`,
  `SalesReturnConsumable`), base-unit rules (`BASE_UNITS` ml/g/pcs) in items, purchases, opening
  stock and CSV import, service link editor in the item form, POS consumable entry on service
  lines (prefilled defaults, extra consumables, stock validation), sale posting to 5100/1210
  at weighted average cost with usage snapshots and stock/batch deduction, partial and full
  return restoration at recorded cost, and sale/return reversal stock and cost handling.
  Added `scripts/verify-consumables.ts` to `npm run check`; bumped `public/sw.js` cache to v4; docs updated.
- Practice / demo data reset: added `src/lib/demo-data.ts` (clear, seed, reset),
  `scripts/demo.ts` (`npm run demo:reset`, `npm run demo:clear`), admin Settings card with
  confirm and automatic safety backup, audit rows `DEMO_CLEAR` / `DEMO_SEED` / `DEMO_RESET`,
  and `scripts/verify-demo-reset.ts` (22 checks) in `npm run check`; bumped `public/sw.js`
  cache to v5; docs updated.
- POS layout refresh: Current bill card sits on the left at twice the width of the Quick pick
  card on the right; mobile shows Quick pick first. The bill card holds the search bar; typing
  shows a result list under the search field (SKU, name, barcode, category, unit, stock or
  service badge, price and Select / Add), and Clear or Escape closes it. The separate Quick
  pick card holds the All/Services/Products tabs and item cards. Clicking a result or card
  adds it to the bill; a search result also clears the search. Below the lines, the bill has a
  compact two-column block: Customer and **Bill remarks (optional)** on the left (remarks save to
  `Sale.notes`) and a small totals box on the right (Subtotal, highlighted Bill discount input,
  VAT rows when on, Total, staff commission). Payment sits in its own compact box with the
  Complete Sale button. Bumped `public/sw.js` cache to v8.
- Feature pack: migration `feature_pack` (credit terms and due dates on credit sales and
  purchases, `Category` and `Item.categoryId`, `ItemPriceHistory`, `SalePayment` provider /
  transaction / fee fields, `PaymentSettlement`, `VatReturn`, `User.passwordHash`,
  `PasskeyCredential`). Added due-bill helper and Aging overdue bills, Dues page due date and
  status, `/masters/categories`, item category select and POS Quick pick category filter, MIS
  sales by category, item price history, QR provider and fee posting at POS, `/settlements`
  memo records, `/vat-returns` admin tracker, password and passkey login (`src/lib/auth/
  webauthn.ts`, `/api/auth/passkey/*`, `/account`), `scripts/verify-features.ts` in
  `npm run check`; bumped `public/sw.js` cache to v9; docs updated.
- Feature pack review fixes: passwords are read raw on save (spaces kept); password tries on
  accounts with no password give a hint and write no failure row; lockout text is generic for
  PIN, password and passkey. Settlement Use button fills the form, reloads when the row is
  already in the URL, Clear resets controlled fields and a save remounts the empty form. VAT
  credit brought forward comes only from the previous BS month with a draft/missing warning;
  Aging overdue days use the as-of date; shared date helpers replace local date code; dues row
  keys include the party; WebAuthn trimmed (DER-only signatures, small CBOR subset, shared
  cookie helper, unused fields removed); dead helpers and unused `OpenBill` fields removed.
  `scripts/verify-features.ts` has 77 checks.
- Passkey HTTPS fix: real Chrome rejected passkey setup on the HTTPS shop IP address with
  `SecurityError` ("This is an invalid domain") because WebAuthn RP IDs must be domain names.
  The passkey API routes now reject IP-literal hosts with a clear message, `passkeySupport()`
  detects IP addresses, insecure pages and unsupported browsers, and the login and account
  pages show the matching note and disable the passkey buttons on an IP address. `LAN_HTTPS.md`
  now adds a shop name (`parlour.local`) to the certificate and DNS/hosts, and uses
  `https://parlour.local:3443` for passkeys. `scripts/verify-features.ts` has 76 checks.
- CI workflow and open bills fix: added `.github/workflows/ci.yml` to run the type check, lint,
  build and `npm run check` on pull requests and pushes to `main` against a fresh migrated and
  seeded test database
  (`prisma/ci.db`). `loadOpenBills()` now defaults `asOf` to `nepalToday()` (12:00 UTC of the
  Nepal civil day) instead of `new Date()`, so today's credit bills show on the Dues page all
  day; this also removes the time-of-day failure in `scripts/verify-features.ts`.
- POS consumable search picker: adding a service on POS Billing no longer adds linked
  consumables to the bill. Each service line starts with no consumables. Staff search consumable
  items (name, SKU or barcode) and select each one used; a service line can carry any number of
  different consumables. Linked consumables show first in the search list with their default
  quantity as a hint. Item form helper text updated.
- POS layout refresh: moved the item search bar and results into the Quick pick card. Desktop
  width split is `minmax(0,1fr)` for Current bill and `minmax(280px,30%)` for Quick pick (70/30
  with a 280px floor; still from the `lg` breakpoint, 1024px). Quick pick tiles use a compact
  two-column grid with smaller text; search results are compact rows. On desktop the Quick pick
  card is sticky (top 5rem, max height 100vh - 6rem) with its own scroll area, so it stays
  visible while the bill scrolls. Mobile still shows Quick pick first in one column and does not
  stick.
- POS consumables soft check: before checkout, a non-blocking panel warns when a service line
  has usual consumables linked but none are added (with one-tap buttons that add each usual
  item at its default amount, blank when no default is set) or when an added consumable has a
  blank amount (usual items get a button to fill the usual amount). Complete Sale stays
  enabled; blank amounts are still not recorded.
- Payroll, academy and fee accounting: migration `payroll_academy` (staff pay fields, salary
  revisions, advances, repayments, payments, payroll runs/lines, courses, batches, students,
  enrollments, fee receipts, adjustments; backfills staff codes and adds accounts 1150, 1300,
  2160, 2170, 4210, 4400). Added `src/lib/payroll-service.ts`, `src/lib/academy-service.ts`,
  `src/lib/accounting/control-accounts.ts`; extended `staff-service.ts`, `reversal-service.ts`
  (admission invoice reversal guard, enrollment relation), `sales-service.ts` (one 2150 line per
  staff with party tag), `till.ts` (`FEE_COLLECTION`), `post.ts` (reversal keeps STAFF/STUDENT
  tags), `voucher.ts` (party types), `coa.ts`, `demo-data.ts`. New UI under `/payroll` (runs,
  new run, run detail, payslip, staff payments, staff advances, staff account) and `/academy`
  (courses & batches, students, student detail, fees & dues, receipt print), staff master form
  updates, sidebar groups, report builders/registry/icons for `payroll-register` and
  `academy-fees` (13 reports), report-count updates in verification scripts, new
  `scripts/verify-payroll.ts` and `scripts/verify-academy.ts` in `npm run check`; bumped
  `public/sw.js` cache to v10; docs updated. Fixed three review findings before commit:
  control-account helpers negated a promise without `await` (gave NaN); payroll line creation
  now connects the `staff` relation; academy due/paid helpers ignore reversed vouchers.
- BS calendar: migration `bs_calendar` (`BsCalendarYear`); added `src/lib/bs-calendar.ts`
  (engine + runtime cache), `bs-calendar-seed.ts` (BS 2000-2090 baseline copied from
  `nepali-date-converter`), `bs-calendar-server.ts` (DB loader, called from
  `getCurrentUser` and after backup restore), `bs-calendar-service.ts` (validation, add,
  CSV/JSON import, optional online feed fetch, audit `BS_CALENDAR_YEAR_ADD`); `dates.ts`
  now converts from the engine (full parity with the package for every BS day 2000-2090).
  Seed writes the 91 baseline rows. New admin screen `/settings/bs-calendar` with status,
  add-year form with live preview, file import preview/Apply, online check preview/Apply,
  and the BS year table; quick link on Settings and a sidebar link. Added
  `data/bs-calendar.json` update feed and `scripts/verify-bs-calendar.ts` (58 checks) to
  `npm run check`; bumped `public/sw.js` cache to v11; docs updated.
- BS calendar edit and limited list: the BS calendar year table shows the latest 10 years
  with a "Show all N years" toggle. Each row has an Edit button: `editBsCalendarYear()` in
  `bs-calendar-service.ts` validates continuity (start = day after previous year ends; month
  days sum = later year start minus start; last year can change 365/366), saves the row with
  source "edited" (creating an override row for bundled years), and writes
  `BS_CALENDAR_YEAR_EDIT` with the old values. New `editBsYearAction`, Edit form in
  `bs-calendar-panels.tsx`, `?edited=` banner, edit checks in `verify-bs-calendar.ts`
  (73 checks); bumped `public/sw.js` cache to v12; docs updated.
- Dual-date snapshots: migration `dual_date_snapshots` adds BS snapshot columns for
  purchase line and batch expiry, fiscal year close range/close date, VAT filing date and
  item price history; `dates.ts` adds `requireDualDate`, `optionalDualDate` and
  `isDualDatePairValid` write guards used by `batches.ts`, `purchases-service.ts`,
  `fiscal-year.ts`, `vat-return-service.ts` and new `item-price-history.ts`. Added
  `src/lib/dual-date-backfill.ts`, `scripts/backfill-dual-dates.ts` and
  `npm run db:backfill-dates`; screens show both dates from stored snapshots (expiry page,
  year-end close table, VAT filed date, price history table). Added
  `scripts/verify-dual-date.ts` (48 checks) to `npm run check`; bumped cache to v13; docs
  updated.
- Dual-date display audit: checked all app screens, print pages (receipt, academy fee receipt,
  payslip, report sheet) and report CSV/PDF exports for business dates with only AD shown.
  Fixed the two remaining AD-only lists: the Stocktake recent list now shows the stored BS and AD
  snapshots (`Stocktake.bsDate` / `adDate`) instead of the creation timestamp, and Customer
  Wallet activity now has a Date column with the stored BS and AD snapshots
  (`WalletTransaction.bsDate` / `adDate`). Receipts, payslips and report exports already show
  BS dates (or dual dates); report date columns use BS dates and dual period range text. Bumped
  `public/sw.js` cache to v14; docs updated.
- BS date hints on AD date fields: added `src/components/bs-date-hint.tsx` (`DateInputWithBs`
  and `BsDateHint`) and `src/components/bs-calendar-client-sync.tsx`, which copies the BS
  calendar rows into the browser cache from the app layout so hints use added or edited
  years. Inputs keep their AD values and formats; a live BS date hint shows the matching
  BS date (or a clear message when the date is outside the calendar). Added hints to student
  admission, enrollment and fee due dates, batch start/end, staff join date and salary
  effective date, purchase date and line expiry, payroll posting date, manual expiry batch
  date, appointment date, settlement date, VAT filed date, voucher/journal/note date,
  reversal date and custom report range dates. Bumped `public/sw.js` cache to v15; docs
  updated.
- Stock ledger foundation: migration `stock_ledger` (`Item.stockValuePaisa`, `StockMovement`);
  `src/lib/stock-ledger.ts` (`applyStockMovement`, `stockStateOf`, `stockOutValuePaisa`,
  `nextStockState`, `postStockLedgerOpeningEntries`); Opening, purchase, sale, returns,
  adjustment, stocktake and reversal services now use the shared stock writer and write
  movement rows. Added cutover opening helper and `scripts/backfill-stock-opening.ts`
  (`npm run db:backfill-stock`). Added `buildStockLedger()` report (`stock-ledger`, 12 requested
  columns, totals, 1200/1210 accounting tie table and notes) with registry/icon/count updates;
  inventory page uses `stockValuePaisa`; demo reset clears movements. Fixed `loadBalances()`
  double-counting pre-period lines in `cumNet`. Added `scripts/verify-stock-ledger.ts`;
  updated legacy reversal WAC expectations and report counts; bumped cache to v16; docs
  updated.
- SKU and batch/expiry tracking: added `src/lib/sku.ts` and `scripts/backfill-sku.ts`
  (`npm run db:backfill-sku`) for SKU normalisation, case-insensitive uniqueness, auto codes,
  CSV import and backfill; item form and pickers show SKU. Migration `sku_batch_tracking`
  adds `StockBatchMovement`; `batches.ts` keeps `createBatch()` and `consumeBatchesFifo()`
  compatible and adds movement links, targeted batch consumption, sales-return batch restore and
  reversal mirroring. `adjustStock()` accepts an optional `batchId`; expiry write-off passes it.
  Opening balances accept optional batch number and expiry. Added
  `scripts/verify-sku-batches.ts` to `npm run check`; bumped cache to v17; docs updated.
- Purchase form, searchable pickers and register pagination: added
  `src/components/ui/searchable-select.tsx`, `src/components/ui/pagination.tsx` and
  `src/lib/pagination.ts`. Rebuilt `/purchases/new` with a searchable supplier picker, scan bar
  (barcode, SKU, old SKU, supplier item code or name; Enter adds a row), compact items table
  with line subtotal, and 1000-character remarks; purchase action notes limit raised to 1000 and
  vendor phone/barcode passed to the form. Replaced growing entity selects with `SearchableSelect`
  in purchase, wallet, vendor payments, dues, appointments, inventory adjustment, expiry batch,
  returns, academy fees/students/courses, payroll payments/advances, settlements, vouchers,
  reports period filter, till forms, POS (category, staff, customer, bank), item form/list and
  VAT month; fixed small enum selects stay native. Added page/skip/take + count pagination to
  sales, purchases, returns, journals, notes, vendor payments, reversals, wallet, dues,
  inventory adjustments, payroll payments, payroll advances/repayments, settlements and academy
  fees. No schema change. Bumped `public/sw.js` cache to v19; docs updated.
- Pagination edge fix and shelf-life date refresh: pagination helpers now resolve pages past the
  last page and redirect to the last page while keeping other query values; added
  `scripts/verify-pagination.ts` to `npm run check` for out-of-range pages and page URLs.
  Changing the purchase date now refreshes the shelf-life expiry suggestion on each selected
  item line. Bumped `public/sw.js` cache to v20; docs updated.
- Purchase basket name-only rows: removed the per-row product picker and "Add line" button.
  Basket rows show only the product name. Items are added only by scanning or typing in the top
  bar. The remove button now also removes the last row so a wrong item can be removed and added
  again. Bumped `public/sw.js` cache to v21; docs updated.
- Responsive purchase basket: replaced the wide scrolling table with a grid layout. Below 1280px
  each item shows the product name and remove button at the top, with labelled fields below. From
  1280px it shows a compact single-row table that fits the content width. Bumped `public/sw.js`
  cache to v22; docs updated.
- Phone-width purchase and sales list fix: purchases and sales lists now show card rows below 1280px
  with total, supplier/customer, and action buttons visible without horizontal scrolling. Desktop
  tables stay from 1280px. Bumped `public/sw.js` cache to v23; docs updated.
- Company Profile & Setup and PAN/VAT billing type: new admin `/settings/company` page with
  identity, reporting calendar, contact/financial fields, logo presets, PNG/JPG upload with
  client-side visible-bounds crop/resize/compress, live header badge and receipt preview. Added
  canonical `CompanyProfile.billingType` (PAN/VAT) and profile identity/contact/logo fields;
  seeded PAN default, migrated existing `vatEnabled` shops to VAT. PAN billing adds no VAT on
  sales or purchases, prints PAN Invoice, hides the tax line on preview/receipt, and blocks VAT
  Returns; VAT billing adds the configured rate to sales and purchases, prints Tax Invoice and
  enables VAT Returns. Wired through sales/purchase services, POS, purchase entry, receipts,
  dashboard, VAT Summary report and VAT Return save guard. Added
  `scripts/verify-company-setup.ts`. Bumped `public/sw.js` cache to v24; docs updated.
- Report company letterhead: added shared `ReportCompany` metadata to report documents and party
  statements. Report HTML header, CSV export header rows and PDF export now show company address,
  PAN/VAT tax ID, phone, email, website and registration number. Uploaded logo shows in the HTML
  report header and is embedded as an image in PDF (PNG/JPEG support); CSV adds a `Logo: uploaded`
  marker. Extended `scripts/verify-company-setup.ts` for all reports and both exports. Bumped
  `public/sw.js` cache to v25; docs updated.
- QR settlement gap fix: `/settlements` now shows pending QR collections from sales and due
  receipts paid into `QR_SETTLEMENT` accounts, grouped by account, collection BS date and
  provider (the sale fee already posted is shown; due receipts join the provider-chosen-at-
  settlement group). `PaymentSettlement` now stores `sourceBankAccountId` and a unique
  `voucherId`, and `SalePayment`/`DueReceipt` link to the settlement; migration
  `qr_settlement_voucher`. `recordSettlement` validates the pending group, gross, fee (not less
  than the fee already posted at sale) and an active CURRENT/SAVINGS destination bank, then
  posts a balanced JOURNAL voucher (Dr bank net, Dr 6050 Bank Charges for any new fee, Cr QR
  settlement ledger), links the settled rows and writes the audit row. Linked settlement
  vouchers cannot be reversed directly. Extended `scripts/verify-features.ts` (95 checks) for
  pending sale + due receipt groups, settlement voucher lines/fees/balance, links, QR ledger
  zeroing, bank net and rejection cases. Bumped `public/sw.js` cache to v26; docs updated.
- Quick action dialogs: added `src/components/ui/quick-action-dialog.tsx` using the native
  `<dialog>` element with `showModal()`, a scrollable body, close button, Escape/backdrop close and
  URL query state so Back closes the dialog and server-action redirects close it after a save.
  Converted the inline forms on `/settlements` (Record settlement quick button, plus Use row
  buttons that prefill the dialog), `/till` (Cash in / cash out quick button), `/payroll/advances`
  (Give advance quick button) and `/academy/students` (Add student quick button, plus Edit opens
  the same dialog) to pop-up dialogs. No schema change. Bumped `public/sw.js` cache to v27; docs
  updated.
- Whole-project quick action dialogs: applied the same quick-button plus scrollable pop-up dialog
  design to all inline action forms in the app, with identical behaviour in browser, mobile and
  PWA. Converted masters (categories, vendors, customers, banks, staff, items), accounts, academy
  courses/fees/students, appointments, dues, wallet, vendor payments, inventory/expiry/stocktake,
  journals, notes, voucher reversal, VAT returns, payroll payments, returns, till open/close, staff
  advance repayment, my account security forms, and settings PIN/user forms. Settings also uses
  dialogs for demo reset/clear, backup settings, restore upload, BS calendar add/edit/online/import,
  opening balances, CSV import, and year-end close. Full-page workflows such as POS, new purchase,
  new payroll run, and company profile stay full pages. Bumped `public/sw.js` cache to v29; docs
  updated.
- Compact ERP UI pass: reduced shell padding, header height and sidebar default width; widened
  data pages to 1600px and report/statement pages to 1280px; reduced card, button, field, badge,
  table cell and dialog spacing across the shared primitives and pages. Fixed party statements and
  reports so the filter card and report sheet have the same width, made the period filter a compact
  responsive toolbar with the BS range summary, and compacted the journal, note, staff payment and
  return dialogs (return lines stack item details and the return quantity input on mobile without
  sideways scrolling). Reviewed the pass at 1920px and kept POS, purchase entry, payroll month,
  settings and company profile at 1280px or less, capped the student search and report party or
  account filters, and fixed the customer/vendor statement filter width. Checked pages with real
  records at 1920px (filled payroll run and staff payments, student profile and fee receipts,
  purchase bills and purchase-return list) and kept payroll, academy work pages and return bill
  lists at 1280px or less so their tables and cards stay tight. Bumped `public/sw.js` cache to
  v32; docs updated.
- Data-heavy 1920px review: checked customer and vendor statements, `/inventory/expiry` and all 17
  filled reports with real records at 1920px (sales, purchases with expiry batches, write-offs,
  returns, payroll run and payments, academy students and fees). Moved Day Book, Stock Ledger,
  Batch Traceability & Recall and Batch Profit & Expiry Loss to the 1600px shell; the other
  reports, statements and batch pages stay at 1280px. Added an optional `nowrap` flag to report
  columns and used it for dates, voucher/document numbers, types, stages, batches and statuses so
  short cells stay on one line. No horizontal page or table overflow. Bumped `public/sw.js` cache
  to v33; docs updated.
- Register and list 1920px review: checked sales, dues, vendor payments, journals, notes, VAT
  returns, wallet, returns, reversals, settlements, till, appointments, staff payments and
  advances, courses, stocktake, masters, accounts and purchases at 1920px with real records.
  Narrowed dues, vendor payments, VAT returns, staff advances, customers, vendors, staff and bank
  accounts to the 1280px shell so sparse rows stay tight; kept sales, journals, notes, reversals,
  returns, till, accounts, items and other dense registers at 1600px. Fixed the Monthly VAT
  Returns header so the month filter and action button stay on one row at 1920px; no horizontal
  page or table overflow. Bumped `public/sw.js` cache to v34; docs updated.
- UI compaction review cleanup: compacted the remaining old table padding on the payroll run
  form, settlements tables and settings users list, aligned leftover stat cards and panels to
  `p-4` padding and the `rounded-lg` radius, set page heading icons to one size, and simplified
  the README width notes so they list the 1600px pages. No schema change. Bumped `public/sw.js`
  cache to v35; docs updated.
- Chart of Accounts groups and child ledgers: the top button is now "Add Account Group" and
  creates header-only groups; every group row has "Add child ledger" for a postable ledger
  under it, with inherited type/class and an indented parent tree in the list. Added the Bank
  account flag with linked bank detail fields (bank name, account number, branch, type) so a
  bank ledger created or edited in Chart of Accounts creates or syncs its BankAccount record
  for POS Bank / QR, receipts, payments and settlements; new ledgers under 1020 Bank Accounts
  force it. All flag checkboxes (Group, Till, Cash, Bank, Active) stack vertically with a
  short note; Cash/Bank/Till apply to Asset ledgers only, and the Bank flag cannot be removed
  when posted. No schema change. Bumped `public/sw.js` cache to v36; docs updated.
- Chart of Accounts review cleanup: simplified the account form parent lookup and page group
  options, locked the Bank flag and bank fields for every ledger under 1020 Bank Accounts
  (create and edit), rejected child groups under 1020, added a duplicate-code check and a
  clearer immutable-field message, and restored default checkbox alignment for forms without
  a note. Fixed the dev-only Turbopack crash by limiting Tailwind's source scan to `src`
  files, so `next dev` no longer reads locked SQLite files on save. Moved the account save
  rules into `src/lib/accounts-service.ts` and added `scripts/verify-accounts.ts` (31 checks,
  rolled back) to `npm run check`. No schema change. Bumped `public/sw.js` cache to v37; docs
  updated.
- Audit hardening follow-ups (D1–D9): restore takes an exclusive maintenance lock, returns 503
  for blocked requests/API routes, drains active Prisma operations and runs the swap inside a
  maintenance bypass. Sessions add a 15-minute idle limit with sliding cookie refresh and a
  `sessionVersion` claim revoked on PIN/password change, PIN reset and disable; own security
  actions refresh the current cookie. Auth and passkey cookies set `Secure` only behind HTTPS,
  and localhost-only `dev:local`/`start:local` scripts are documented. QR bank type and
  deactivation guards, passkey options login throttle, return/appointment note limits and a
  root error screen were added. Daily backups are single-flight. Migration
  `20261231150000_session_and_query_indexes` adds AuditLog/Voucher indexes and User.sessionVersion;
  `nextVoucherNo` uses raw SQL with 5-digit support and report queries are capped at 10,000 rows
  with a clear error. Added `scripts/verify-hardening.ts` (44 checks) to `npm run check`.
  Bumped `public/sw.js` cache to v38; docs updated.
- Split returns screens: `/returns` is now Sales Return only and `/returns/purchases` is Purchase
  Return only. Added Purchase Return to the Purchases & Stock menu group (Buying) and renamed
  the Billing & Customers link to Sales Return. Updated return entry back links, purchase
  return redirect/revalidation, the sales list link and the dashboard quick action. Both
  registers now use the shared `RegisterFilterCard` with search, status, date and return-type
  filters (validated by `src/lib/register-filters.ts`), kept in pagination links with Clear
  actions and filtered empty states. Extended `scripts/verify-followups.ts` to check the
  purchase return stock movement and vendor statement debit/closing payable. No schema change.
  Bumped `public/sw.js` cache to v40; docs updated.
- Added BS filter support: new `BsDayRecord` and `BsMonth` reference tables plus migration
  `20270101142131_bs_filter_support`; `src/lib/bs-reference-data.ts` rebuilds them from the BS
  calendar on seed, calendar edits/refresh and stale startup load. Extended
  `src/lib/register-filters.ts` and the shared `RegisterFilterCard` with BS date range, BS month
  and BS quarter controls and rolled them out across registers, payroll, audit, academy,
  inventory, appointments and masters. Report and statement periods accept BS month, quarter
  and range, and exports keep them. Added `scripts/verify-register-filters.ts` to `npm run check`.
  Bumped `public/sw.js` cache to v41.
- Added the header fiscal year switcher (cookie), global search page `/search`, dark mode with a
  toggle and no-flash startup script, and Refresh buttons for server recalculation. Month and
  quarter filters now show only the 12 months and 4 quarters (Q1-Q4) of the selected fiscal
  year, and register/report/VAT filters default to that year. Bumped `public/sw.js` to v42.
- Data integrity audit: `postVoucher` now validates every party tag and requires the correct
  existing party on control accounts; sales returns reverse staff commission and store it on
  `SalesReturnLine` (migration `20270102140000_sales_return_commission`); the Staff Commission
  report includes returns; manual vouchers require AR/AP parties and reject controlled and QR
  settlement accounts; direct bank flows and their pickers reject QR settlement accounts, and
  their payment labels now say Bank account. Added `src/lib/data-integrity.ts` and
  `scripts/verify-data-integrity.ts` to `npm run check`. Bumped `public/sw.js` cache to v50.
- Extended `src/lib/data-integrity.ts` to reconcile each customer's receivables (1100) and
  each vendor's payables (2000) across source documents (credit sales, due receipts, due
  returns, credit purchases, purchase returns, vendor payments, manual and opening vouchers),
  party ledgers and control accounts. Added `CUSTOMER_RECEIVABLE_RECON`,
  `CUSTOMER_RECEIVABLE_CONTROL`, `VENDOR_PAYABLE_RECON` and `VENDOR_PAYABLE_CONTROL` issues.
  Only manual and opening voucher types count as non-document sources, so an orphan SALES,
  RECEIPT or return voucher is flagged. Added a due sales return, opening balances, a reversed
  credit sale, return-party mismatch, orphan voucher and deliberate ledger/control mismatch
  checks to `scripts/verify-data-integrity.ts` (28 checks). No schema change.
- Restore validation and year-end close now run `collectDataIntegrityIssues()` and block on any
  issue. `validateBackup()` rejects backups with data integrity problems, and
  `closeFiscalYear()` refuses to close until issues are fixed. Added restore-gate checks to
  `scripts/verify-phase4.ts` and close-gate checks to `scripts/verify-data-integrity.ts`
  (30 checks). No schema change.
