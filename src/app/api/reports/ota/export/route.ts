import { NextResponse } from "next/server";
import { tooManyRequests } from "@/lib/api-rate-limit";
import { takeRateLimit } from "@/lib/rate-limit";
import { getSession } from "@/lib/auth";
import { otaRevenueXlsx } from "@/lib/ota-revenue-xlsx";
import { can } from "@/lib/permissions";
import { listBookingsByCheckIn } from "@/lib/repos";
import { otaRevenueReport, parseOtaReportQuery } from "@/lib/sales-report";

export async function GET(request: Request) {
  const user = await getSession();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));
  if (!can(user.role, "exportOtaRevenue")) return NextResponse.json({ error: "Không có quyền" }, { status: 403 });
  const limited = takeRateLimit(`ota-export:${user.id}`, 6, 60_000);
  if (!limited.ok) return tooManyRequests(limited, "Đang xuất quá nhanh. Hãy đợi một lát.");
  const params = new URL(request.url).searchParams;
  const query = parseOtaReportQuery({
    grain: params.get("grain"),
    date: params.get("date"),
    from: queryWantsRange(params) ? params.get("from") : "",
    to: queryWantsRange(params) ? params.get("to") : "",
    source: params.get("source"),
  });
  const bookings = await listBookingsByCheckIn(query.from, query.to);
  const report = otaRevenueReport(bookings, query.from, query.to, query.source);
  const bytes = otaRevenueXlsx(report.lines);
  const filename = `doanh-thu-ota-${query.from}_${query.toInclusive}.xlsx`;
  return new NextResponse(new Blob([bytes]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}

function queryWantsRange(params: URLSearchParams) {
  return Boolean(params.get("from") || params.get("to"));
}
