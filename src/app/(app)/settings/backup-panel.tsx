"use client";

import { useActionState } from "react";
import { Download, HardDriveUpload, RefreshCw, RotateCcw, Upload } from "lucide-react";
import { createBackupAction, restoreBackupAction, uploadRestoreAction } from "./actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { FormError } from "@/components/form-field";
import type { ActionState } from "@/lib/forms";

export type BackupRow = { name: string; sizeText: string; createdText: string };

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

export function BackupPanel({ backups }: { backups: BackupRow[] }) {
  const [createState, createAction] = useActionState<ActionState, FormData>(createBackupAction, {});
  const [uploadState, uploadAction] = useActionState<ActionState, FormData>(uploadRestoreAction, {});

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Create a backup</CardTitle>
          <CardDescription>
            Saves a complete copy of the SQLite database into the <code>backups</code> folder on
            this computer. You can keep working while the backup runs. A backup is also saved
            automatically each time a till is closed; the newest 10 automatic backups
            (<code>auto-close-*.db</code>) are kept, and manual backups are never removed.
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
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
            Keep a copy off this PC. Backups stay on this computer only, so copy the newest backup
            to a USB drive or another computer often. If this PC is lost or broken, backups on its
            disk are lost too.
          </p>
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
                    <th className="px-4 py-2 font-medium">File</th>
                    <th className="px-4 py-2 font-medium">Created</th>
                    <th className="px-4 py-2 text-right font-medium">Size</th>
                    <th className="px-4 py-2 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {backups.map((b) => (
                    <tr key={b.name} className="border-t last:border-b-0">
                      <td className="px-4 py-2 font-mono text-xs">{b.name}</td>
                      <td className="whitespace-nowrap px-4 py-2 text-xs text-muted-foreground">
                        {b.createdText}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2 text-right font-mono text-xs">
                        {b.sizeText}
                      </td>
                      <td className="px-4 py-2">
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
            integrity and Parlour POS tables) before anything is replaced.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form
            action={uploadAction}
            onSubmit={(e) => {
              const ok = window.confirm(
                "Restore the database from the uploaded file?\n\nAll current data will be replaced. " +
                  "A safety copy of the current database is saved first.",
              );
              if (!ok) e.preventDefault();
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium leading-none">Backup file (.db)</span>
              <Input
                type="file"
                name="file"
                accept=".db,application/vnd.sqlite3,application/octet-stream"
                required
                className="h-9 w-72 py-1.5 text-xs file:mr-3 file:rounded file:border-0 file:bg-secondary file:px-2 file:py-1 file:text-xs file:font-medium file:text-secondary-foreground"
              />
            </label>
            <SubmitButton variant="outline" pendingText="Uploading and restoring...">
              <Upload className="h-4 w-4" /> Upload and restore
            </SubmitButton>
          </form>
          <FormError error={uploadState.error} />
          <p className="text-xs text-muted-foreground">Maximum file size: 50 MB.</p>
        </CardContent>
      </Card>
    </div>
  );
}
