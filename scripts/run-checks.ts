// Run every verification script in order with an isolated backup folder.
// This keeps checks on a temporary database away from the real ./backups folder.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scripts = [
  "verify-fiscal-year.ts",
  "verify-phase1.ts",
  "verify-phase2.ts",
  "verify-accounts.ts",
  "verify-phase3.ts",
  "verify-phase4.ts",
  "verify-reversal.ts",
  "verify-stock-ledger.ts",
  "verify-sku-batches.ts",
  "verify-batch-followups.ts",
  "verify-security.ts",
  "verify-auto-backup.ts",
  "verify-till-ledger.ts",
  "verify-manual-voucher.ts",
  "verify-credit-debit-notes.ts",
  "verify-party-statements.ts",
  "verify-followups.ts",
  "verify-consumables.ts",
  "verify-demo-reset.ts",
  "verify-features.ts",
  "verify-payroll.ts",
  "verify-academy.ts",
  "verify-bs-calendar.ts",
  "verify-dual-date.ts",
  "verify-pagination.ts",
  "verify-company-setup.ts",
  "verify-hardening.ts",
  "verify-register-filters.ts",
  "verify-route-guards.ts",
  "verify-permissions.ts",
  "verify-data-integrity.ts",
];

const root = process.cwd();
const backupDir = mkdtempSync(path.join(tmpdir(), "parlour-check-backups-"));
let exitCode = 0;

try {
  for (const script of scripts) {
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", path.join(root, "scripts", script)],
      {
        cwd: root,
        env: { ...process.env, PARLOUR_BACKUP_DIR: backupDir },
        stdio: "inherit",
      },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) {
      console.error(`\nCheck failed: scripts/${script}`);
      exitCode = result.status ?? 1;
      break;
    }
  }
} finally {
  rmSync(backupDir, { recursive: true, force: true });
}

if (exitCode !== 0) process.exit(exitCode);
