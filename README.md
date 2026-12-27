# Parlour POS

Offline-first POS, inventory and NFRS/NAS double-entry accounting for a beauty parlour and
retail shop in Nepal. Runs on one Windows PC over the shop Wi-Fi and installs as a PWA.

- Next.js 16 (App Router, TypeScript) + Tailwind CSS + shadcn/ui style components
- SQLite through Prisma, WAL mode, database file at `prisma/parlour.db`
- Dual AD / BS dates with Nepali fiscal year (Shrawan 1 – Ashadh end)
- Money stored as integer paisa
- Local username + PIN login (Admin, Cashier), wrong-PIN lockout. No cloud, no CDN, no
  third-party auth.

Backups are saved automatically each time a till is closed. Copy the newest backup to a USB
drive or another computer often: backups stay on this PC only.

See [agent.md](agent.md) for the full architecture rules, phase plan and current status.

## Setup (first time)

```bash
cp .env.example .env      # then set a long random AUTH_SECRET
npm install
npm run db:migrate
npm run db:seed
npm run check
```

## Run on the shop LAN

```bash
npm run build
npm run start             # listens on 0.0.0.0:3000
```

Open `http://<shop-pc-ip>:3000` from any device on the same Wi-Fi. In Edge or Chrome use
"Install app" to add it as a desktop or phone app.

## Default logins

| User | PIN | Role |
| --- | --- | --- |
| `admin` | `1234` | Admin |
| `cashier` | `1111` | Cashier |

Change these PINs in **Settings → Change my PIN** after first sign-in. Admin can add or
disable users and reset PINs in Settings.

## Status

- Phase 1 — Foundation, COA and PWA: done
- Phase 2 — Masters and till management: done
- Phase 3 — POS billing, purchases and double-entry engine: done
- Phase 4 — NFRS/NAS reports and backups: done (day book, general ledger, trial balance,
  trading, P&L, balance sheet, cash flow, aging, MIS; CSV/PDF export; backup and restore)
- Voucher reversal: done (admin-only screen to reverse posted vouchers; stock, average cost and
  till entries are corrected; original and reversal vouchers both stay in reports and net to zero)
- Admin security & shop settings: done (shop profile edit, add/disable/enable users, change own
  PIN, reset user PIN, block after 5 wrong PINs in 15 minutes for 15 minutes, audit log viewer
  with search)
- Automatic backups: done (a backup is saved on every till close, the newest 10 automatic
  backups are kept, the dashboard shows the last backup age and reminds you to copy backups
  to a USB drive or another computer)
- Till float and handover: done (the opening float is posted in the ledger from a chosen source
  account and the counted closing cash is handed over to a chosen account, so Cash in Till
  matches the cash drawer and the cash flow statement; till vouchers cannot be reversed)
- Manual journals and expenses: done (admin-only Journal & Expense screen posts balanced
  JOURNAL (JV) and expense PAYMENT (PAY) vouchers with an optional customer or vendor party;
  Cash in Till entries still go through the till screen)
- Credit and debit notes: done (admin-only Credit & Debit Notes screen posts balanced CREDIT_NOTE
  (CRN) and DEBIT_NOTE (DBN) vouchers for returns and adjustments with an optional customer or
  vendor party; notes do not change stock quantities)
- Customer and vendor statements: done (`/statements/customers` and `/statements/vendors` show
  opening balance, sub-ledger entries and closing balance from tagged Accounts Receivable /
  Accounts Payable lines for a chosen period)
