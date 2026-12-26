import { existsSync, readFileSync } from "node:fs";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { backupPathFor } from "@/lib/backup-service";

export const runtime = "nodejs";

// Download one backup file. Admin only.
export async function GET(
  _request: NextRequest,
  ctx: { params: Promise<{ name: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Sign in required.", { status: 401 });
  if (user.role !== "ADMIN") {
    return new NextResponse("Only an admin can download backups.", { status: 403 });
  }

  const { name } = await ctx.params;
  let filePath: string;
  try {
    filePath = backupPathFor(name);
  } catch {
    return new NextResponse("Invalid backup file name.", { status: 400 });
  }
  if (!existsSync(filePath)) {
    return new NextResponse("Backup not found.", { status: 404 });
  }

  const data = readFileSync(filePath);
  return new NextResponse(new Uint8Array(data), {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.sqlite3",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Content-Length": String(data.length),
      "Cache-Control": "no-store",
    },
  });
}
