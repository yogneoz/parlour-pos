# Parlour POS

Offline-first POS, inventory and NFRS/NAS double-entry accounting for a beauty parlour and
retail shop in Nepal. Runs on one Windows PC over the shop Wi-Fi and installs as a PWA.

- Next.js 16 (App Router, TypeScript) + Tailwind CSS + shadcn/ui style components
- SQLite through Prisma, WAL mode, database file at `prisma/parlour.db`
- Dual AD / BS dates. Fiscal years are created by the admin in Settings → Fiscal years with standard BS dates (Shrawan 1 to the last day of Asar); vouchers link to their fiscal year.
- Money stored as integer paisa
- Local sign-in with PIN, optional password and passkeys (Cashier, Supervisor, Manager and
  Admin), lockout after 5 wrong tries (sign-in and discount approval PINs). Passkeys need localhost or an HTTPS shop name, not an IP address (see
  [LAN_HTTPS.md](LAN_HTTPS.md)). No cloud, no CDN, no third-party auth.

Backups are saved automatically each time a till is closed, once a day when the app is opened,
and on demand. Set a second-copy folder (USB drive or network folder) in Settings → Backups so
a copy leaves this PC.

See [agent.md](agent.md) for the full architecture rules, phase plan and current status.

## Setup (first time)

```bash
cp .env.example .env      # then set a long random AUTH_SECRET
npm install
npm run db:migrate
npm run db:seed
```

After first sign-in on a new database, open **Settings → Fiscal years** and create the first fiscal year with standard BS dates (Shrawan 1 to the last day of Asar; for example 2084/85, 2084-04-01 to 2085-03-31 BS) before billing, posting vouchers, loading demo data or running `npm run check`. The date form fills the name and end date from the start date. Create the next fiscal year there when a new fiscal year starts. The app does not create fiscal years from the BS calendar.

On an existing database, run `npm run db:migrate` and then `npm run db:backfill-dates` after a schema update that adds BS date snapshots. For the stock ledger upgrade also run `npm run db:backfill-stock` once to post the cutover opening stock entry. Both backfills are safe to run again. Run `npm run db:migrate` to create the `RolePermission` and `UserPermission` tables before saving role or per-user permission changes; without those tables the app uses the built-in default role permissions and stores no per-user exceptions. The same update adds the discount approval threshold on Company Profile, the approver link on sales and the failed-approval audit rows.

## Run on the shop LAN

```bash
npm run build
npm run start             # listens on 0.0.0.0:3000
```

Open `http://<shop-pc-ip>:3000` from any device on the same Wi-Fi. In Edge or Chrome use
"Install app" to add it as a desktop or phone app.

To install the app on phones and other devices, serve it over HTTPS with the included
`scripts/https-proxy.mjs` front door. Passkeys also need a shop name on the Wi-Fi, not an
IP address. See [LAN_HTTPS.md](LAN_HTTPS.md).

## Default logins

| User | PIN | Role |
| --- | --- | --- |
| `admin` | `1234` | Admin |
| `cashier` | `1111` | Cashier |

Change these PINs in **My Account** after first sign-in. You can also set a password and add
passkeys there. Admin can add, disable or change the role of users and reset PINs in Settings.
Settings → Roles & Permissions lets Admin choose what Cashier, Supervisor and Manager can open
and do; Admin always has all 46 operations. Each user row has a Permissions link for per-user
exceptions, such as letting one Cashier approve discounts or blocking one Supervisor from it.
Settings is split by task: Backup & Restore, Company Profile, User Access, Demo Data, Opening
Balances & Setup and Audit Log each need their own permission.

Login accounts are the `User` table. Manage them at **Settings → Users & access** (add user,
role, disable, reset PIN, Permissions). **Masters → Staff** is a separate list for staff pay,
commission rates and advances. A staff record has no login and gives no permissions.

## Practice / demo data

The demo set adds 2 services, 2 base-unit consumables, 1 retail product, 1 customer,
1 vendor, 1 staff member, 1 opening stock purchase and 1 open till.

- **Reset demo data:** `npm run demo:reset` or **Settings → Practice / demo data → Reset demo data**.
  Removes all practice records, then loads fresh demo data.
- **Clear practice data:** `npm run demo:clear` or **Settings → Practice / demo data → Clear
  practice data**. Removes all practice records and leaves the app empty.

Both commands save a safety backup first. They keep users, PINs, shop profile, chart of
accounts and backup settings. They remove all sales, purchases, items, parties, staff, stock,
tills, vouchers and audit history.

## Status

- Phase 1 — Foundation, COA and PWA: done
- Phase 2 — Masters and till management: done
- Phase 3 — POS billing, purchases and double-entry engine: done
- Phase 4 — NFRS/NAS reports and backups: done (day book, general ledger, trial balance,
  trading, P&L, balance sheet, cash flow, aging, MIS; CSV/PDF export; backup and restore)
- Voucher reversal: done (needs the Voucher Reversal permission; stock, average cost and
  till entries are corrected; original and reversal vouchers both stay in reports and net to zero)
- Admin security & shop settings: done (shop profile edit, add/disable/enable users, change user
  role, reset user PIN, block after 5 wrong sign-in attempts in 15 minutes for 15 minutes, limit
  wrong discount approval PIN tries the same way, audit log viewer with search)
- Roles & permissions: done (Cashier, Supervisor, Manager and Admin; editable 46-operation
  matrix at Settings → Roles & Permissions with role cards, module filter, search, collapsible
  modules, per-role Enable all/Disable all and a users table with inline role change; per-user
  exceptions on each user's Permissions page; changes guard pages, actions, API routes, sidebar
  menus, dashboard cards and global search; a route-to-permission list and check fail when a
  protected page, action or API route has no guard; Admin always has all operations)
- Automatic backups: done (a backup is saved on every till close, the newest 10 automatic
  backups are kept, the dashboard shows the last backup age and reminds you to copy backups
  to a USB drive or another computer)
- Till float and handover: done (the opening float is posted in the ledger from a chosen source
  account and the counted closing cash is handed over to a chosen account, so Cash in Till
  matches the cash drawer and the cash flow statement; till vouchers cannot be reversed)
- Manual journals and expenses: done (Journal & Expense screen needs the Journal & Expense
  permission; posts balanced JOURNAL (JV) and expense PAYMENT (PAY) vouchers with an optional
  customer or vendor party; Cash in Till entries still go through the till screen)
- Credit and debit notes: done (Credit & Debit Notes screen needs the Credit & Debit Notes
  permission; posts balanced CREDIT_NOTE (CRN) and DEBIT_NOTE (DBN) vouchers for returns and
  adjustments with an optional customer or vendor party; notes do not change stock quantities)
- Customer and vendor statements: done (`/statements/customers` and `/statements/vendors` show
  opening balance, sub-ledger entries and closing balance from tagged Accounts Receivable /
  Accounts Payable lines for a chosen period)
- Follow-up pack: done
  - Partial sales returns (`/returns`, SRN voucher, restock, VAT and discount reversal, cash /
    bank / due refund) and purchase returns (PRN voucher, WAC restatement, payable and input
    VAT reversal); both reversible
  - VAT billing: choose PAN or VAT billing type in Company Profile & Setup; VAT adds the saved
    rate on sales bills and purchases, prints Tax Invoice, enables VAT Returns and the VAT Summary
    report; PAN bills print PAN Invoice with no VAT
  - Year-end close: `/settings/year-end` closes a past fiscal year to Retained Earnings (CLS
    voucher) and locks it against new postings and reversals
- Fiscal years: `/settings/fiscal-years` creates each fiscal year with standard BS dates
  (Shrawan 1 to the last day of Asar), rejects non-standard dates, duplicates and overlaps, links
  new vouchers to an open fiscal year, and keeps old records on their old fiscal year; header,
  filters and reports list only created fiscal years and use its row dates and name. A fiscal
  year with no vouchers and no year-end close can be edited or deleted from the list
  - Opening balances (customer dues, vendor payables, opening stock) and CSV import for
    customers, vendors and items in `/settings/setup`
  - Customer wallet: top-up (`/wallet`), pay from wallet at POS, refunds on sale reversal
  - Staff master with commission rate (`/masters/staff`), appointments with double-booking
    block (`/appointments`), commission posted to Staff Commission Payable 2150 and Staff
    Commission report
  - Stocktake (`/inventory/stocktake`) and expiry batches (`/inventory/expiry`, FIFO batches on
    purchases)
  - Owner dashboard with today/month sales, 7-day trend, top services, dues, payables, cash,
    low stock, today's appointments, backup warnings and quick actions
  - Safer billing: idle lock, role-based discount approval (Manager and Supervisor can approve
    by default; Cashier needs an approver with the Discount Approval permission), approver picker
    with active users who can approve, per-line discounts and staff on bill lines
  - Discount controls: a shop threshold lets a Cashier give small discounts alone; the approver
    is saved on the sale; failed approval PIN tries block after 5 tries in 15 minutes; the
    Discounts & Approvals report shows discounts by Cashier and by approver
  - Daily backups with a second-copy folder (USB / network) and backup alerts; LAN HTTPS guide
    and dependency-free proxy (`LAN_HTTPS.md`, `scripts/https-proxy.mjs`)
- Chart of Accounts groups and child ledgers: done (Add Account Group creates header-only
  groups; each group row has Add child ledger for a ledger that takes postings, with all six
  account types and inherited type/class; the list shows the parent tree; the Bank account flag
  adds bank details and creates or syncs the bank record used by POS Bank / QR and settlements,
  and ledgers under 1020 Bank Accounts must be bank ledgers; every flag checkbox stacks
  vertically with a short note)
- Quick action dialogs: action forms across the app open from quick buttons in one shared pop-up
  dialog design for browser, mobile and PWA. The dialog scrolls, and closes with Escape, the
  backdrop, its close button or Back. This covers settlements, till, payroll, students, fees,
  courses, masters, accounts, dues, wallet, vendor payments, inventory, journals, notes, reversals,
  VAT returns, returns, appointments, account/settings security forms, backup/demo actions, BS
  calendar actions, opening balances, CSV import and year-end close.
- Compact ERP layout: tighter page and card spacing, smaller header, sidebar and radius, denser
  tables, filters and fields, and the same compact dialog design on desktop and mobile. Reports
  and customer/vendor statements use full-width printable sheets that match the filter card
  width, and wide return forms stack their line details on mobile without sideways scrolling.
  Dense registers and wide tables use the 1600px shell (sales, purchases, journals, notes,
  reversals, returns, settlements, till, accounts, items, courses and batches, BS calendar, and
  the Day Book, Stock Ledger, Batch Traceability and Batch Profit reports); short columns such
  as dates, voucher numbers and status stay on one line. POS, purchase entry, payroll, academy
  fees and students, wallet, dues, vendor payments, VAT returns, sparse trackers, entry forms and
  most settings stay at 1280px or less so rows and fields do not spread on large screens.
- Sidebar menu: groups are Overview, Sales & Customers, Purchases & Stock, Finance & Accounts,
  Payroll & Staff, Academy, Reports & Tax, Master Data & Setup and Administration, with
  collapsible groups, menu search, Expand all/Collapse all, saved open groups and active
  highlighting. Fiscal Years and Roles & Permissions have direct links under Administration.
  Each link is filtered by the signed-in role's permission keys, and empty groups are hidden.
  Collapse, search and active highlighting work on the visible links.
- Service consumable tracking: done (salon consumables use base units ml, g or pcs; services
  link their usual consumables with hint amounts; on each POS service line staff search and
  select any number of consumables used and enter the actual quantity, nothing is added
  automatically; before checkout a soft, non-blocking check offers one-tap buttons to add
  usual consumables at their default amounts when a service has none added, and flags blank
  amounts; retail products stay separate; sale deducts consumable stock at
  weighted average cost to 5100/1210; partial and full returns restore the same share of
  recorded usage at its recorded cost; sale and return reversals put stock and cost back)
- Practice / demo data reset: done (Settings → Practice / demo data has Reset demo data and
  Clear practice data buttons, each with confirm and a safety backup first; CLI commands
  `npm run demo:reset` and `npm run demo:clear`)
- Feature pack: done
  - Credit terms: customers and vendors can have credit days; credit bills save a due date,
    and `/dues` plus the Aging report show overdue bills with days overdue
  - Item categories: `/masters/categories` with a category on each item, a category filter in
    POS Quick pick, and MIS sales by category
  - Item price history: sale price and purchase cost changes are saved and shown on the item
    edit page
  - QR / wallet fees and settlements: bank payments can carry a provider, transaction id and
    fee (bank debited net, fee to Bank Charges); `/settlements` shows pending QR collections
    from sales and due receipts paid into QR settlement accounts, and each recorded payout
    posts a JOURNAL voucher that moves the money to an actual bank account and records any
    new provider fee
  - Monthly VAT returns: `/vat-returns` (admin) shows live BS-month figures, saves a draft
    snapshot, locks a filed return with its IRD acknowledgement number, and carries credit
    forward from the previous BS month only with a warning when that month is missing or draft
  - Password and passkey login: each user can set a password and add passkeys (WebAuthn) in
    `/account`; login accepts PIN, password or passkey with the same lockout. Passkeys need
    `localhost` or the HTTPS shop name, not an IP address; on an IP address the page shows a
    clear note and PIN or password still work
- Payroll, academy and fee accounting (phases 1–3): done
  - Staff pay: `/masters/staff` now stores pay basis (commission only, salary only, or salary +
    commission), monthly salary, salary effective date, pay day and join date, and gives each
    staff a staff code; salary changes keep a revision history
  - Payroll: `/payroll` monthly runs by BS month (Dr 6000 salary + allowance / Cr 2160 net
    salary per staff, Cr 1300 advance recovery, Cr 2200 TDS), editable basic salary for unpaid
    days, payslip, monthly run list and Payroll Register report; one run per month until reversed
  - Staff payments and advances: `/payroll/payments` pays salary payable and/or unpaid commission
    (one 2150 line per staff, overpayment blocked); `/payroll/advances` gives and records
    repayment of salary advances; `/payroll/staff/[id]` shows the staff account
  - Academy: `/academy/courses` courses and batches with capacity and status;
    `/academy/students` student profiles, admissions and status changes (drop needs zero due);
    admission invoice posts the fee receivable to 1150 and discounts to 4210
  - Fees: `/academy/fees` collects fees, records advance fees, applies advances, waives fees and
    refunds; cash receipts update the till (`FEE_COLLECTION`); `/academy/receipt/[id]` prints
    the fee receipt; Academy Fees report shows collections and live outstanding dues
  - Roles: payroll and academy edits need their own permissions (Payroll Runs, Staff Payments,
    Staff Advances, Courses & Batches, Students, Fees & Dues, Fee Adjustments); cashiers can
    collect fees with Fees & Dues; waivers, advances, applications and refunds need Fee
    Adjustments; admission invoices cannot be reversed directly (use waiver, refund or adjustment)
- BS calendar beyond 2090: done (the app converts BS dates with its own calendar: BS 2000 to
  2090 are bundled and seeded into the `BsCalendarYear` table; **Settings → BS Calendar** lets
  an admin add the next BS year by hand with a live preview, import a CSV or JSON file, or run
  an optional online check of `data/bs-calendar.json` from the project's GitHub page and apply
  it after a preview; the year table shows the latest 10 years (Show all to see the rest) and
  each year has an Edit button to correct its month days or start date, including bundled
  years, with a check that the calendar stays continuous; dates outside the calendar show a
  clear message that names the screen instead of failing silently)
- Stock ledger foundation: done (every stock change writes a stock movement row through one
  shared update function and keeps item stock value and WAC; existing stock gets an idempotent
  opening cutover entry; the new Stock Ledger report shows Product SKU & Name, Unit Cost,
  Opening Qty, Opening Value, Received Qty, Received Value, Delivered Qty, Delivered Value,
  Damaged Qty, Closing Qty, WAC Rate and Closing Value (NPR), totals, and a tie table against
  Inventory 1200 and 1210)
- SKU and batch/expiry tracking: done (SKUs are saved in upper case and unique without regard
  to case; blank SKUs get automatic SRV-, PRD- or CON- codes; item CSV import and
  `npm run db:backfill-sku` use the same rules; stock movements link to batches; purchases and
  opening stock create linked batches; sales returns and reversals restore the original batches;
  expiry write-off takes only the selected batch; opening stock accepts optional batch and expiry
  details)
- SKU/batch follow-ups: done (POS blocks expired-batch sales and shows batch/expiry in the cart;
  batch-aware stocktake and adjustments; purchase returns from the original purchase batch with a
  supplier claim reason; sales return condition restock, hold aside or write off; per-item
  batch/expiry rule, shelf life and supplier item code; old SKU history and old-code search;
  home expiry and missing-batch worklist; expiry/unbatched stock, batch traceability and batch
  profit reports; `/inventory/labels` prints shelf labels, item labels and batch tags with Code
  39 barcodes)
- Purchase form upgrade, searchable pickers and register pagination: done (searchable supplier
  picker, barcode/SKU scan bar, compact items table with line totals and a larger 1000-character
  remarks field; batch, expiry, shelf life and supplier item code stay active. Purchase basket
  rows show only the product name, and items are added only through the scan/type bar. Basket rows
  wrap on small screens so the product name and remove button stay visible without sideways
  scrolling. Purchase and sales lists use card rows on small screens so receipt and return buttons
  stay visible. Searchable
  dropdowns cover customers, students, products, staff, vendors, banks, accounts, categories,
  batches and month filters. Registers show server-side pages for sales, purchases, returns,
  journals, notes, vendor payments, reversals, wallet, dues, inventory adjustments, payroll
  payments and advances, settlements and academy fee lists)
- Company Profile & Setup and PAN/VAT billing type: done (admin `/settings/company` combines
  company identity, registered address, PAN/VAT tax payer type, tax ID, registration number,
  legal name, tagline, reporting calendar, contact/financial settings, logo presets and PNG/JPG
  upload with automatic crop/resize/compress, plus live badge and document preview. The saved
  billing type drives POS, purchases, receipts, dashboard, VAT Summary and VAT Returns: PAN has no
  VAT and blocks VAT Returns, VAT charges the saved rate and unlocks VAT Returns. Existing posted
  bills keep their saved VAT amounts)
- Report letterheads and exports: done (all reports and customer/vendor statements show the saved
  company name, address, PAN/VAT tax ID, phone, email, website, registration number and uploaded
  logo; CSV export repeats the text header and a logo marker, and PDF export embeds the uploaded
  PNG/JPG logo image; period and basis lines remain below the letterhead)
