import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { requireUser } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { formatNepalDateTime } from "@/lib/dates";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PasswordCard, PasskeysCard, PinCard, type PasskeyRow } from "./account-security";

export const metadata: Metadata = { title: "My Account" };
export const dynamic = "force-dynamic";

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const user = await requireUser();
  const { saved, error } = await searchParams;

  const [account, passkeys] = await Promise.all([
    prisma.user.findUnique({
      where: { id: user.id },
      select: { passwordHash: true },
    }),
    prisma.passkeyCredential.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, label: true, transports: true, createdAt: true, lastUsedAt: true },
    }),
  ]);

  const passkeyRows: PasskeyRow[] = passkeys.map((p) => ({
    id: p.id,
    label: p.label,
    transports: p.transports,
    createdText: formatNepalDateTime(p.createdAt),
    lastUsedText: p.lastUsedAt ? formatNepalDateTime(p.lastUsedAt) : "",
  }));

  const savedText =
    saved === "pin"
      ? "Your PIN was changed. Use the new PIN next time you sign in."
      : saved === "password"
        ? "Your password was saved. Use it on the login screen with the Password tab."
        : saved === "passkey-removed"
          ? "Passkey removed."
          : null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">My Account</h1>
          <p className="text-sm text-muted-foreground">
            Sign-in methods for{" "}
            <span className="font-medium text-foreground">@{user.username}</span> ({user.name}): PIN,
            password and passkeys. Every change is saved in the audit log.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link href="/">Back to dashboard</Link>
        </Button>
      </div>

      {savedText && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-900">
          <CheckCircle2 className="h-4 w-4" />
          {savedText}
        </div>
      )}
      {error === "passkey" && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-destructive">
          That passkey was not found on your account.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <PinCard />
        <PasswordCard hasPassword={Boolean(account?.passwordHash)} />
      </div>

      <PasskeysCard passkeys={passkeyRows} />

      <Card className="border-dashed">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">How sign-in works</CardTitle>
          <CardDescription>
            On the login screen, pick your user and choose PIN, Password or Passkey. Five wrong
            attempts in 15 minutes block sign-in for 15 minutes. Passkeys are checked on this PC only:
            no internet or third-party service is used.
          </CardDescription>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground">
          Admins can reset another user&apos;s PIN in Settings &amp; Backup. A user who forgets a
          password can still sign in with their PIN and set a new password here.
        </CardContent>
      </Card>
    </div>
  );
}
