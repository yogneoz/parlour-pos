import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser, userHasPermission } from "@/lib/auth/current-user";
import { prisma } from "@/lib/db";
import { friendlyError } from "@/lib/errors";
import { fiscalYearRangeMap, getSelectedFiscalYear, listFiscalYears } from "@/lib/fiscal-year";
import { paramValue, resolvePeriod } from "@/lib/reports/period";
import { buildReport, defaultLedgerAccountId, getReportDef, isReportSlug } from "@/lib/reports/builders";
import { documentToCsv } from "@/lib/reports/csv";
import { documentToPdf } from "@/lib/reports/pdf";

// CSV / PDF export for a report: /api/reports/<slug>/export?format=csv|pdf&fy=...|from=...&to=...[&accountId=...]
export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ slug: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Sign in required.", { status: 401 });
  if (!(await userHasPermission(user, "reports.view"))) {
    return new NextResponse("You do not have permission to export reports.", { status: 403 });
  }

  const { slug } = await ctx.params;
  const def = getReportDef(slug);
  if (!def || !isReportSlug(slug)) {
    return new NextResponse("Report not found.", { status: 404 });
  }

  const sp = request.nextUrl.searchParams;
  const format = sp.get("format") === "pdf" ? "pdf" : "csv";
  const [defaultFiscalYear, fiscalYearRows] = await Promise.all([
    getSelectedFiscalYear(),
    listFiscalYears(),
  ]);
  const period = resolvePeriod(
    {
      fy: paramValue(sp.get("fy") ?? undefined),
      from: paramValue(sp.get("from") ?? undefined),
      to: paramValue(sp.get("to") ?? undefined),
      bsMonth: paramValue(sp.get("bsMonth") ?? undefined),
      bsQuarter: paramValue(sp.get("bsQuarter") ?? undefined),
      fromBs: paramValue(sp.get("fromBs") ?? undefined),
      toBs: paramValue(sp.get("toBs") ?? undefined),
    },
    { defaultFiscalYear, fiscalYearRanges: fiscalYearRangeMap(fiscalYearRows) },
  );
  let accountId = paramValue(sp.get("accountId") ?? undefined) ?? null;
  if (slug === "general-ledger" && !accountId) {
    // Same default as the report page, so a plain export link also works.
    accountId = await defaultLedgerAccountId(prisma);
  }

  let doc;
  try {
    doc = await buildReport(prisma, slug, period, { accountId });
  } catch (err) {
    return new NextResponse(friendlyError(err, "Could not build this report."), {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const filename = `${slug}-${period.fileStem}.${format}`;
  if (format === "pdf") {
    const bytes = documentToPdf(doc);
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(bytes.length),
        "Cache-Control": "no-store",
      },
    });
  }

  const csv = documentToCsv(doc);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
