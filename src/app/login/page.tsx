import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Sparkles } from "lucide-react";
import { getCurrentUser } from "@/lib/auth/current-user";
import { safeNextPath } from "@/lib/auth/safe-next";
import { prisma } from "@/lib/db";
import { ThemeToggle } from "@/components/theme-toggle";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const user = await getCurrentUser();
  if (user) redirect("/");
  const { next } = await searchParams;
  const [company, users] = await Promise.all([
    prisma.companyProfile.findUnique({ where: { id: 1 } }),
    prisma.user.findMany({
      where: { active: true },
      orderBy: [{ role: "asc" }, { username: "asc" }],
      select: { username: true, name: true, role: true },
    }),
  ]);

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-gradient-to-br from-rose-50 via-background to-pink-100 px-4 py-10 dark:from-rose-950/40 dark:via-background dark:to-pink-950/30">
      <div className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-rose-200/50 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 -right-24 h-80 w-80 rounded-full bg-pink-200/50 blur-3xl" />
      <div className="absolute right-4 top-4 z-10">
        <ThemeToggle />
      </div>

      <div className="relative w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-rose-900/20">
            <Sparkles className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight">{company?.name ?? "Parlour POS"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Local POS, Inventory &amp; Accounting
          </p>
        </div>

        <LoginForm
          next={safeNextPath(next)}
          users={users}
        />

        <p className="mt-4 text-center text-xs text-muted-foreground">
          Runs fully offline on your shop Wi-Fi. No internet needed.
        </p>
      </div>
    </main>
  );
}
