// Pure helpers for the dashboard backup status: human age + overdue flag.

/** A backup older than this is shown with a warning on the dashboard. */
export const BACKUP_STALE_HOURS = 24;

export type BackupAge = { ageMs: number; text: string; stale: boolean };

/** Human age of a backup, e.g. "just now", "5 minutes ago", "3 hours ago", "2 days ago". */
export function formatBackupAge(createdAt: Date, now: Date = new Date()): BackupAge {
  const ageMs = Math.max(0, now.getTime() - createdAt.getTime());
  const minutes = Math.floor(ageMs / 60_000);
  const hours = Math.floor(ageMs / 3_600_000);
  const days = Math.floor(ageMs / 86_400_000);
  let text: string;
  if (ageMs < 60_000) text = "just now";
  else if (ageMs < 3_600_000) text = `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  else if (ageMs < 86_400_000) text = `${hours} hour${hours === 1 ? "" : "s"} ago`;
  else text = `${days} day${days === 1 ? "" : "s"} ago`;
  return { ageMs, text, stale: ageMs > BACKUP_STALE_HOURS * 3_600_000 };
}
