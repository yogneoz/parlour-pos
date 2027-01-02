"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Download, HardDriveUpload, RefreshCw, RotateCcw, Upload } from "lucide-react";
import {
  createBackupAction,
  restoreBackupAction,
  runDailyBackupAction,
  updateBackupConfigAction,
  uploadRestoreAction,
} from "./actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { QuickActionDialog } from "@/components/ui/quick-action-dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { FormError } from "@/components/form-field";
import type { ActionState } from "@/lib/forms";

export type BackupRow = { name: string; sizeText: string; createdText: string };

export type BackupSettingsView = {
  dailyEnabled: boolean;
  secondaryDir: string;
  lastDailyText: string;
  lastDailyStatus: string;
  lastDailyMessage: string;
  lastOffsiteText: string;
  lastOffsiteStatus: string;
  lastOffsiteMessage: string;
};

function RestoreRowButton({ name }: { name: string }) {
  const [state, formAction] = useActionState<ActionState, FormData>(restoreBackupAction, {});
  return (
    <div className="flex flex-col items-end gap-1">
      <form
        action={formAction}
        onSubmit={(e) => {
          const ok = window.confirm(
            `Restore the database from ${name}?\n\nAll current data will be replaced by this backup. ` +
              "A safety copy of the current database is saved first.",
          );
          if (!ok) e.preventDefault();
        }}
      >
        <input type="hidden" name="name" value={name} />
        <SubmitButton variant="outline" size="sm" pendingText="Restoring...">
          <RotateCcw className="h-3.5 w-3.5" /> Restore
        </SubmitButton>
      </form>
      {state.error && <p className="max-w-xs text-right text-xs text-destructive">{state.error}</p>}
    </div>
  );
}

export function BackupPanel({
  backups,
  settings,
  warnings,
  action,
}: {
  backups: BackupRow[];
  settings: BackupSettingsView;
  warnings: string[];
  action?: string;
}) {
  const [createState, createAction] = useActionState<ActionState, FormData>(createBackupAction, {});
  const [uploadState, uploadAction] = useActionState<ActionState, FormData>(uploadRestoreAction, {});
  const [configState, configAction] = useActionState<ActionState, FormData>(
    updateBackupConfigAction,
    {},
  );
  const [dailyState, dailyAction] = useActionState<ActionState, FormData>(runDailyBackupAction, {});

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Daily backup &amp; second copy</CardTitle>
          <CardDescription>
            A daily backup (<code>daily-YYYYMMDD-HHMMSS.db</code>) runs once a day when the app is
            opened and keeps the newest 10 copies. Set a second folder on a USB drive or network
            folder to get a copy outside this PC, and you get a warning here and on the dashboard
            when a backup or copy fails.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {warnings.length > 0 && (
            <div className="space-y-1 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
              {warnings.map((w) => (
                <p key={w} className="font-medium">
                  Warning: {w}
                </p>
              ))}
            </div>
          )}
          <div className="grid gap-2 text-xs sm:grid-cols-2">
            <div className="rounded-lg border bg-background/60 px-3 py-2">
              <p className="font-medium">Last daily backup</p>
              <p className="mt-0.5 text-muted-foreground">
                {settings.lastDailyText || "Not run yet"}
                {settings.lastDailyStatus ? ` · ${settings.lastDailyStatus}` : ""}
              </p>
              {settings.lastDailyMessage && (
                <p className="mt-0.5 break-words text-muted-foreground">{settings.lastDailyMessage}</p>
              )}
            </div>
            <div className="rounded-lg border bg-background/60 px-3 py-2">
              <p className="font-medium">Last second copy</p>
              <p className="mt-0.5 text-muted-foreground">
                {settings.secondaryDir
                  ? `${settings.lastOffsiteText || "Not run yet"}${settings.lastOffsiteStatus ? ` · ${settings.lastOffsiteStatus}` : ""}`
                  : "Second folder not set"}
              </p>
              {settings.lastOffsiteMessage && settings.secondaryDir && (
                <p className="mt-0.5 break-words text-muted-foreground">{settings.lastOffsiteMessage}</p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild>
              <Link href="/settings?action=backup-settings" scroll={false}>
                Backup settings
              </Link>
            </Button>
            <form action={dailyAction} className="inline">
              <SubmitButton variant="outline" pendingText="Creating daily backup...">
                Run daily backup now
              </SubmitButton>
            </form>
          </div>
          <FormError error={dailyState.error} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Create a backup</CardTitle>
          <CardDescription>
            Saves a complete copy of the SQLite database into the <code>backups</code> folder on
            this computer and copies it to the second folder when one is set. You can keep working
            while the backup runs. A backup is also saved automatically each time a till is closed
            (<code>auto-close-*.db</code>, newest 10 kept) and once a day
            (<code>daily-*.db</code>, newest 10 kept). Manual backups are never removed.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form action={createAction} className="flex flex-wrap items-center gap-3">
            <SubmitButton pendingText="Creating backup...">
              <RefreshCw className="h-4 w-4" /> Create backup now
            </SubmitButton>
            <span className="text-xs text-muted-foreground">
              Files are named <code>parlour-YYYYMMDD-HHMMSS.db</code> in Nepal time.
            </span>
          </form>
          <FormError error={createState.error} />
          {!settings.secondaryDir && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
              Keep a copy off this PC. Set a second folder on a USB drive or network folder in
              Backup settings so a lost or broken PC does not take every backup with it.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Backups on this computer</CardTitle>
            <Badge variant="secondary">{backups.length}</Badge>
          </div>
          <CardDescription>
            Download a copy to a USB drive, or restore the database to an earlier state. Restore
            asks for confirmation and saves a safety copy first.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {backups.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <HardDriveUpload className="h-8 w-8 text-muted-foreground/50" />
              No backups yet. Create your first backup before you start billing.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-t bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-1.5 font-medium">File</th>
                    <th className="px-3 py-1.5 font-medium">Created</th>
                    <th className="px-3 py-1.5 text-right font-medium">Size</th>
                    <th className="px-3 py-1.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {backups.map((b) => (
                    <tr key={b.name} className="border-t last:border-b-0">
                      <td className="px-3 py-1.5 font-mono text-xs">{b.name}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs text-muted-foreground">
                        {b.createdText}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs">
                        {b.sizeText}
                      </td>
                      <td className="px-3 py-1.5">
                        <div className="flex flex-wrap items-start justify-end gap-2">
                          <Button asChild variant="ghost" size="sm">
                            <a href={`/api/backups/${encodeURIComponent(b.name)}`}>
                              <Download className="h-3.5 w-3.5" /> Download
                            </a>
                          </Button>
                          <RestoreRowButton name={b.name} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Restore from an uploaded file</CardTitle>
          <CardDescription>
            Use a backup file from another computer or a USB drive. The file is checked (SQLite
            integrity, Parlour POS tables and accounting data integrity) before anything is replaced.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button asChild variant="outline">
            <Link href="/settings?action=restore-upload" scroll={false}>
              <Upload className="h-4 w-4" /> Restore from file
            </Link>
          </Button>
          <p className="text-xs text-muted-foreground">Maximum file size: 50 MB.</p>
        </CardContent>
      </Card>

      {action === "backup-settings" && (
        <QuickActionDialog
          title="Daily backup & second copy"
          description="Set the daily backup and the second copy folder, then save."
          closeHref="/settings"
        >
          <form action={configAction} className="space-y-4">
            <label className="flex items-start gap-3 rounded-lg border bg-background/60 p-3 text-sm">
              <input
                type="checkbox"
                name="dailyEnabled"
                defaultChecked={settings.dailyEnabled}
                className="mt-0.5 h-4 w-4 accent-rose-700"
              />
              <span>
                <span className="font-medium">Daily backup</span>
                <span className="block text-xs text-muted-foreground">
                  Runs automatically once per day (Nepal date) when any page is opened. A failed run
                  is retried on the next page load.
                </span>
              </span>
            </label>
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium">Second copy folder (USB drive or network folder)</span>
              <Input
                name="secondaryDir"
                defaultValue={settings.secondaryDir}
                maxLength={500}
                placeholder="e.g. E:\\ParlourBackups or \\\\server\\share\\parlour-backups"
              />
              <span className="text-xs text-muted-foreground">
                Leave empty to keep backups on this PC only. The folder must be writable; each
                manual backup and daily backup is copied there, and daily copies are rotated to 10.
              </span>
            </label>
            <FormError error={configState.error} />
            <SubmitButton pendingText="Saving...">Save backup settings</SubmitButton>
          </form>
        </QuickActionDialog>
      )}

      {action === "restore-upload" && (
        <QuickActionDialog
          title="Restore from an uploaded file"
          description="The file is checked before anything is replaced. A safety copy of the current database is saved first."
          closeHref="/settings"
        >
          <form
            action={uploadAction}
            onSubmit={(e) => {
              const ok = window.confirm(
                "Restore the database from the uploaded file?\n\nAll current data will be replaced. " +
                  "A safety copy of the current database is saved first.",
              );
              if (!ok) e.preventDefault();
            }}
            className="space-y-4"
          >
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium leading-none">Backup file (.db)</span>
              <Input
                type="file"
                name="file"
                accept=".db,application/vnd.sqlite3,application/octet-stream"
                required
                className="h-auto w-full py-1.5 text-xs file:mr-3 file:rounded file:border-0 file:bg-secondary file:px-2 file:py-1 file:text-xs file:font-medium file:text-secondary-foreground"
              />
            </label>
            <FormError error={uploadState.error} />
            <SubmitButton variant="outline" pendingText="Uploading and restoring...">
              <Upload className="h-4 w-4" /> Upload and restore
            </SubmitButton>
            <p className="text-xs text-muted-foreground">Maximum file size: 50 MB.</p>
          </form>
        </QuickActionDialog>
      )}
    </div>
  );
}
