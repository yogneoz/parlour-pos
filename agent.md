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
- Fiscal year: Shrawan 1 to Ashadh end (BS).

## 2. Stack

| Part | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router, TypeScript, Turbopack) |
| UI | Tailwind CSS v4, shadcn/ui style components (`src/components/ui`), lucide-react |
| DB | SQLite via Prisma 6 (`prisma/parlour.db`), WAL mode |
| Dates | `nepali-date-converter` wrapped by `src/lib/dates.ts` |
| Auth | Local username + PIN, bcrypt hash, HMAC-signed httpOnly cookie |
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
   Fonts are the local system stack.
6. **Till gate.** No POS sale is allowed unless a TillSession is `OPEN` (Phase 2/3).
7. **Server-side auth.** `src/proxy.ts` is only an optimistic guard. Every page, server
   action and route handler calls `requireUser()` / `requireAdmin()`.
8. **Work phase by phase.** Do not start the next phase until the current phase builds,
   migrates, seeds and passes `npm run check`. Stop and ask for confirmation.

## 4. Commands

```bash
npm install                 # install dependencies
npm run db:migrate          # prisma migrate dev (creates prisma/parlour.db with WAL)
npm run db:seed             # company profile, users, NFRS Chart of Accounts
npm run db:generate         # prisma generate
npm run dev                 # dev server on http://0.0.0.0:3000
npm run build               # production build
npm run start               # production server on http://0.0.0.0:3000
npm run check               # Phase 1 verification script (dates, money, WAL, COA, auth)
npm run icons               # regenerate PWA PNG icons
```

First-time setup on a new PC: copy `.env.example` to `.env`, set a random `AUTH_SECRET`,
then run `npm install`, `npm run db:migrate`, `npm run db:seed`.

Default logins (change the PIN in Settings once that screen exists):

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
src/lib/money.ts            paisa parse/format (string math, no floats)
src/lib/coa.ts              NFRS/NAS Chart of Accounts seed data + type/class rules
src/lib/accounting/voucher.ts  balance invariant helper
src/lib/accounting/post.ts  postVoucher() (only write path), voucher numbering, audit()
src/lib/till.ts             denominations, movement signs, expected cash formula
src/lib/till-service.ts     openTill / addTillMovement / closeTill (take a tx)
src/lib/quantity.ts         quantities as integer milli-units (qty x 1000)
src/lib/forms.ts            server-action form field parsers + ActionState
src/lib/auth/               password hash, session token, current user, server actions
src/proxy.ts                route guard (Next 16 proxy = old middleware)
src/app/login/              PIN login page
src/app/(app)/              protected shell: dashboard, chart of accounts, till
src/app/(app)/till/         open till, cash in/out, close & reconcile
src/app/(app)/masters/      banks, customers, vendors, items (list + ?edit= form)
public/manifest.json        PWA manifest
public/sw.js                service worker (shell cache, offline fallback)
public/offline.html         offline fallback page
scripts/generate-icons.mjs  writes public/icons/*.png (no external deps)
scripts/verify-phase1.ts    checks for Phase 1 invariants
```

## 6. NFRS / NAS Chart of Accounts (seed)

| Code | Account | Type | Class |
| --- | --- | --- | --- |
| 1000 | Cash in Till | ASSET | CURRENT_ASSET |
| 1010 | Petty Cash / Vault | ASSET | CURRENT_ASSET |
| 1020 | Bank Accounts (group) | ASSET | CURRENT_ASSET |
| 1100 | Accounts Receivable | ASSET | CURRENT_ASSET |
| 1200 | Inventory - Retail Stock | ASSET | CURRENT_ASSET |
| 1210 | Inventory - Salon Consumables | ASSET | CURRENT_ASSET |
| 1500 | Property, Plant & Equipment | ASSET | NON_CURRENT_ASSET |
| 1510 | Accumulated Depreciation | ASSET | CONTRA_ASSET |
| 2000 | Accounts Payable | LIABILITY | CURRENT_LIABILITY |
| 2100 | Customer Advances & Package Liabilities | LIABILITY | CURRENT_LIABILITY |
| 2200 | Duties & Taxes Payable (VAT/TDS) | LIABILITY | CURRENT_LIABILITY |
| 3000 | Owner's Capital | EQUITY | EQUITY |
| 3100 | Retained Earnings | EQUITY | EQUITY |
| 3200 | Current Year Profit/Loss | EQUITY | EQUITY |
| 4000 | Service Revenue | INCOME | REVENUE |
| 4100 | Retail Product Sales | INCOME | REVENUE |
| 4200 | Discount Allowed | INCOME | CONTRA_REVENUE |
| 4300 | Other Income | INCOME | OTHER_INCOME |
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

## 7. Posting Rules (Phase 3 target — keep the COA consistent)

- POS cash/QR sale: Dr Cash in Till or Bank account, Dr Discount Allowed (4200) if any;
  Cr Service Revenue (4000) / Retail Product Sales (4100). For retail products also
  Dr COGS (5000), Cr Inventory - Retail Stock (1200) at weighted average cost.
- POS credit sale: Dr Accounts Receivable (1100, party = customer); same revenue and COGS lines.
- Due collection: Dr Cash/Bank, Cr Accounts Receivable (party = customer).
- Vendor purchase: Dr Inventory (1200/1210) or expense, Cr Cash/Bank or Accounts Payable (2000, party = vendor).
- Vendor payment: Dr Accounts Payable (2000, party = vendor), Cr Cash/Bank.
- Contra: Dr Bank, Cr Cash in Till (or reverse).
- Stock adjustment / salon consumption: Dr Direct Salon Consumables Used (5100) or loss expense, Cr Inventory.
- Till over/short: post to 6060 Cash Over/Short.

## 8. Phase 2 masters & till

Models added: `BankAccount` (1:1 ledger under 1020, codes 1021–1099), `Customer`,
`Vendor`, `Item`, `TillSession`, `TillMovement`.

- **Chart of Accounts:** system accounts (`isSystem`) are locked. Custom accounts derive
  `normalBalance` from classification via `normalBalanceFor()`. An account with voucher lines
  cannot change type/classification. Admin only.
- **Bank accounts:** admin only. Creating one auto-creates ledger 10xx under 1020 with
  `isBank = true`. Editing syncs the ledger name and active flag.
- **Customers / vendors / items:** admin and cashier. Deactivate with the Active checkbox;
  no hard delete. Item kinds: `SERVICE`, `RETAIL_PRODUCT`, `SALON_CONSUMABLE`. SKU and
  barcode are optional and unique. Reorder level stored as `reorderLevelMilli`.
- **Till:** only one OPEN session at a time. `openTill` stores the business dual date
  (`adDate`, `bsDate`, `bsFiscalYear`) and session number `TILL-<bsYear>-0001`.
  Optional denomination counter for Rs. 1000, 500, 100, 50, 20, 10, 5; if counts are
  entered, the amount must equal their total.
- **Cash in/out:** each movement posts a voucher in the same transaction against a chosen
  counterpart account: Contra (cash/bank or petty cash), Payment (expense), Receipt
  (other). Lines: cash out = Dr counterpart / Cr Cash in Till; cash in = reverse.
- **Till close:** expected = opening float + CASH_IN + CASH_SALE + DUE_COLLECTION − CASH_OUT
  − REFUND (`expectedCashPaisa`). Any difference posts a `TILL_CLOSE` voucher against 6060
  Cash Over/Short (over: Dr Cash in Till / Cr 6060; short: Dr 6060 / Cr Cash in Till).
  Closed sessions are locked; there is no reopen.
- **Voucher numbering:** `postVoucher()` in `src/lib/accounting/post.ts` assigns
  `PREFIX-<bsYear>-NNNN` per type and fiscal year (SALES INV, RECEIPT RCP, PAYMENT PAY,
  PURCHASE PUR, CONTRA CNT, JOURNAL JV, REVERSAL REV, CREDIT_NOTE CRN, DEBIT_NOTE DBN,
  STOCK_ADJUSTMENT STK, TILL_CLOSE TCL). Phase 3 must post sales/purchases through it.
- **Phase 3 hook:** add sales-side movements as `CASH_SALE` / `DUE_COLLECTION` / `REFUND`
  rows on `TillMovement` so the existing expected-cash formula includes them.

## 9. PWA notes

- The service worker registers only in a secure context (HTTPS or `http://localhost`).
  Browsers block service workers and "Install app" on plain `http://<lan-ip>` addresses.
  On a LAN IP over HTTP the app still works while the PC is reachable. For install and
  offline shell on other devices, serve the app over HTTPS on the LAN.
- Bump `CACHE_VERSION` in `public/sw.js` when shell files change.

## 10. Phase Status

- [x] **Phase 1 — Foundation, COA & PWA** (done)
  Next.js 16 + TS + Tailwind, Prisma SQLite with WAL, dual AD/BS helper, NFRS COA seeder,
  local PIN login with ADMIN/CASHIER roles, protected app shell, dashboard, COA viewer,
  PWA manifest + service worker + offline page + icons, `npm run check`.
- [x] **Phase 2 — Masters & Till Management** (done)
  COA add/edit UI with locked system accounts, bank accounts with auto ledger under 1020,
  customer and vendor directories, item masters (SERVICE / RETAIL_PRODUCT /
  SALON_CONSUMABLE), till open with denomination counter, cash in/out posting vouchers,
  close with expected/actual/over-short and TILL_CLOSE voucher, `scripts/verify-phase2.ts`.
- [ ] **Phase 3 — POS Billing, Purchases & Double-Entry Engine** (not started)
  Atomic journal posting service, POS with split payments and multi-bank QR, 80mm thermal
  and A4 print views, customer due collection and ledger, purchase entry with weighted
  average cost, vendor payments.
- [ ] **Phase 4 — NFRS/NAS Reports & Backups** (not started)
  Day book, general ledger, trial balance, trading account, P&L, balance sheet, cash flow,
  aging and MIS reports, CSV/PDF export, SQLite backup and restore.

## 11. Change Log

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
