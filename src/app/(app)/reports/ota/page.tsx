import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ExportExcelButton } from "@/components/export-excel-button";
import { OtaSettleListButton } from "@/components/ota-settle-list-button";
import { ReportTabs } from "@/components/report-tabs";
import { PendingLink } from "@/components/pending-link";
import { QueryForm, QuerySubmit } from "@/components/query-form";
import { Card, Chip, Empty, Field, ListPager, Stat, TabChip } from "@/components/ui";
import { getSession } from "@/lib/auth";
import { listPageSize, pageBounds, parsePage } from "@/lib/booking-desk";
import { SALE_SOURCE_GROUPS, SALE_SOURCE_LABEL, SALE_STATUS_LABEL } from "@/lib/constants";
import { formatDateNumeric, formatPeriodLabel } from "@/lib/datetime";
import { can } from "@/lib/permissions";
import { listBookingTransactions, listBookingsByCheckIn } from "@/lib/repos";
import { bookingInflowSplit, canSettleOtaDebt, formatVnd, isOtaDebt, otaMoneySplit } from "@/lib/sales";
import { CASH_FLOW_KIND_LABEL, formatOtaRangeLabel, otaRevenueReport, parseOtaReportQuery, type ReportGrain } from "@/lib/sales-report";
import type { SaleSource, SaleStatus } from "@/lib/types";

const GRAINS: { id: ReportGrain; label: string }[] = [
  { id: "month", label: "Tháng" },
  { id: "quarter", label: "Quý" },
  { id: "year", label: "Năm" },
];

const OTA_SOURCES = SALE_SOURCE_GROUPS.find((group) => group.label === "OTA")?.values || [];

const STATUS_TONE: Record<SaleStatus, "ok" | "warn" | "danger" | "gold" | "neutral"> = {
  reserved: "gold",
  inhouse: "ok",
  departed: "neutral",
  cancelled: "danger",
  no_show: "warn",
};

function hrefFor(input: { grain?: string; date?: string; from?: string; to?: string; source?: string; page?: number }) {
  const params = new URLSearchParams();
  if (input.from && input.to) {
    params.set("from", input.from);
    params.set("to", input.to);
  } else {
    if (input.grain) params.set("grain", input.grain);
    if (input.date) params.set("date", input.date);
  }
  if (input.source) params.set("source", input.source);
  if ((input.page || 1) > 1) params.set("page", String(input.page));
  const query = params.toString();
  return query ? `/reports/ota?${query}` : "/reports/ota";
}

export default async function OtaRevenuePage({
  searchParams,
}: {
  searchParams: Promise<{ grain?: string; date?: string; from?: string; to?: string; source?: string; page?: string }>;
}) {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "exportOtaRevenue")) redirect("/more");
  const raw = await searchParams;
  const query = parseOtaReportQuery(raw);
  const bookings = await listBookingsByCheckIn(query.from, query.to);
  const all = otaRevenueReport(bookings, query.from, query.to);
  const report = query.source ? otaRevenueReport(bookings, query.from, query.to, query.source) : all;
  const pageSize = listPageSize((await headers()).get("user-agent"));
  const bounds = pageBounds(report.lines.length, parsePage(raw.page), pageSize);
  const rows = report.lines.slice(bounds.start, bounds.start + bounds.take);
  const pageBack = hrefFor({
    grain: query.mode === "period" ? query.grain : undefined,
    date: query.mode === "period" ? query.date : undefined,
    from: query.mode === "range" ? query.from : undefined,
    to: query.mode === "range" ? query.toInclusive : undefined,
    source: query.source,
    page: bounds.page,
  });
  const bookingById = new Map(bookings.map((row) => [row.id, row]));
  const txs = await listBookingTransactions(rows.map((row) => row.id));
  const txsByBooking = new Map<string, typeof txs>();
  for (const tx of txs) {
    const list = txsByBooking.get(tx.bookingId) || [];
    list.push(tx);
    txsByBooking.set(tx.bookingId, list);
  }
  const settleById = new Map(
    rows.map((row) => {
      const booking = bookingById.get(row.id);
      if (!booking || !isOtaDebt(booking.source, booking.otaPaymentMode)) {
        return [row.id, null] as const;
      }
      const transactions = txsByBooking.get(row.id) || [];
      const withTx = { ...booking, transactions };
      const inflow = transactions.length ? bookingInflowSplit(transactions) : null;
      const split = otaMoneySplit({
        source: booking.source,
        otaPaymentMode: booking.otaPaymentMode,
        roomTotal: booking.roomTotal,
        extrasTotal: booking.extrasTotal,
        deposit: booking.deposit,
        refunded: booking.refundTotal ?? inflow?.refunded,
        guestCollected: inflow?.guestCollected,
        otaCollected: inflow?.otaCollected,
        otaCommissionKind: booking.otaCommissionKind,
        otaCommissionValue: booking.otaCommissionValue,
        otaCommissionPercent: booking.otaCommissionPercent,
      });
      return [
        row.id,
        {
          canSettle: canSettleOtaDebt(withTx),
          amount: split.otaDue,
          settled: transactions.some((tx) => tx.kind === "ota"),
        },
      ] as const;
    }),
  );
  const year = query.from.slice(0, 4);
  const periodLabel = query.mode === "range" ? formatOtaRangeLabel(query) : formatPeriodLabel(query.grain, query.from);
  const exportHref = hrefFor({
    grain: query.mode === "period" ? query.grain : undefined,
    date: query.mode === "period" ? query.date : undefined,
    from: query.mode === "range" ? query.from : undefined,
    to: query.mode === "range" ? query.toInclusive : undefined,
    source: query.source,
  }).replace("/reports/ota", "/api/reports/ota/export");
  const monthChips = Array.from({ length: 12 }, (_, index) => {
    const month = String(index + 1).padStart(2, "0");
    return { date: `${year}-${month}-01`, label: String(index + 1) };
  });

  return (
    <main className="booking-desk space-y-3 px-3 py-4 md:space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Doanh thu khách OTA</h1>
          <p className="text-xs text-[#5c6665] md:text-sm">
            Booking.com, Agoda, Traveloka, Trip.com, Expedia, Airbnb và OTA khác. Theo ngày nhận, để đối chiếu từng kỳ với sao kê OTA.
          </p>
        </div>
        <ExportExcelButton href={exportHref} />
      </div>
      {can(user.role, "viewSalesRevenue") ? <ReportTabs active="ota" showSales /> : null}

      <div className="tab-scroller -mx-3 px-3 pb-1">
        {GRAINS.map((item) => (
          <TabChip key={item.id} href={hrefFor({ grain: item.id, date: query.from, source: query.source })} active={query.mode === "period" && query.grain === item.id}>
            {item.label}
          </TabChip>
        ))}
      </div>

      {query.mode === "period" ? (
        <div className="flex items-center justify-between gap-2">
          <PendingLink href={hrefFor({ grain: query.grain, date: shiftPeriod(query.grain, query.from, -1), source: query.source })} className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-teal" pendingLabel="…">
            ‹
          </PendingLink>
          <p className="text-center font-bold">{periodLabel}</p>
          <PendingLink href={hrefFor({ grain: query.grain, date: shiftPeriod(query.grain, query.from, 1), source: query.source })} className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-teal" pendingLabel="…">
            ›
          </PendingLink>
        </div>
      ) : (
        <p className="text-center font-bold">{periodLabel}</p>
      )}

      {query.mode === "period" && query.grain === "month" ? (
        <div className="tab-scroller -mx-3 px-3 pb-1">
          {monthChips.map((item) => (
            <TabChip key={item.date} href={hrefFor({ grain: "month", date: item.date, source: query.source })} active={query.from === item.date}>
              {item.label}
            </TabChip>
          ))}
        </div>
      ) : null}
      {query.mode === "period" && query.grain === "quarter" ? (
        <div className="tab-scroller -mx-3 px-3 pb-1">
          {[1, 2, 3, 4].map((quarter) => {
            const date = `${year}-${String((quarter - 1) * 3 + 1).padStart(2, "0")}-01`;
            return (
              <TabChip key={quarter} href={hrefFor({ grain: "quarter", date, source: query.source })} active={query.from === date}>
                Quý {quarter}
              </TabChip>
            );
          })}
        </div>
      ) : null}

      <QueryForm action="/reports/ota" className="card grid gap-2 p-3 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
        <Field label="Từ ngày">
          <input name="from" type="date" defaultValue={query.mode === "range" ? query.from : ""} />
        </Field>
        <Field label="Đến ngày">
          <input name="to" type="date" defaultValue={query.mode === "range" ? query.toInclusive : ""} />
        </Field>
        <Field label="Kênh">
          <select name="source" defaultValue={query.source}>
            <option value="">Tất cả OTA</option>
            {OTA_SOURCES.map((source) => (
              <option key={source} value={source}>
                {SALE_SOURCE_LABEL[source]}
              </option>
            ))}
          </select>
        </Field>
        <input type="hidden" name="grain" value={query.grain} />
        <input type="hidden" name="date" value={query.date} />
        <QuerySubmit pendingLabel="Đang xem..." className="w-full md:w-auto md:px-6">
          Xem kỳ
        </QuerySubmit>
      </QueryForm>
      {query.error ? <p className="text-sm text-[#c23b3b]">{query.error}</p> : null}

      <div className="tab-scroller -mx-3 px-3 pb-1">
        <TabChip href={hrefFor({ grain: query.grain, date: query.date, from: query.mode === "range" ? query.from : undefined, to: query.mode === "range" ? query.toInclusive : undefined })} active={!query.source}>
          Tất cả
        </TabChip>
        {all.bySource.map(([source, row]) => (
          <TabChip
            key={source}
            href={hrefFor({
              grain: query.grain,
              date: query.date,
              from: query.mode === "range" ? query.from : undefined,
              to: query.mode === "range" ? query.toInclusive : undefined,
              source,
            })}
            active={query.source === source}
          >
            {SALE_SOURCE_LABEL[source as SaleSource] || source} · {row.count}
          </TabChip>
        ))}
      </div>

      <div className="revenue-stats">
        <Stat label="Booking OTA" value={String(report.lines.length)} />
        <Stat label="Tổng gồm VAT" value={formatVnd(report.pnl.ota)} highlight="ok" wide />
        <Stat label="Hoa hồng sàn" value={formatVnd(report.pnl.platformCommission)} tone="text-[#c47b12]" />
        <Stat label="OTA net sau hoa hồng" value={formatVnd(report.pnl.otaNet)} highlight="ok" wide />
        <Stat label="Đã đến ngày nhận" value={String(report.recognizedCount)} />
      </div>

      <Card>
        <h2 className="mb-2 font-bold">Khách OTA ({report.lines.length})</h2>
        {rows.length ? (
          <div className="space-y-2">
            {rows.map((row) => {
              const settle = settleById.get(row.id);
              const showSettle = Boolean(settle && (settle.settled || settle.canSettle));
              return (
                <div key={row.id} className="flex items-start gap-2 rounded-xl bg-sand px-3 py-2">
                  <Link href={`/sales/bookings/${row.id}`} className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold">{row.guestName}</p>
                        <p className="text-xs text-[#5c6665]">
                          {SALE_SOURCE_LABEL[row.source as SaleSource] || row.source} · {row.code} · {row.roomLabel}
                        </p>
                        <p className="text-xs text-[#5c6665]">
                          {formatDateNumeric(row.checkIn)} → {formatDateNumeric(row.checkOut)} · {row.nights} đêm
                        </p>
                        <p className="mt-1 text-xs text-[#5c6665]">
                          {CASH_FLOW_KIND_LABEL[row.kind]} · hoa hồng {formatVnd(row.commission)} · net {formatVnd(row.net)}
                          {row.receivable ? ` · phải thu ${formatVnd(row.receivable)}` : ""}
                          {row.guestDue ? ` · khách còn ${formatVnd(row.guestDue)}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Chip tone={STATUS_TONE[row.status as SaleStatus] || "neutral"}>{SALE_STATUS_LABEL[row.status as SaleStatus] || row.status}</Chip>
                        <span className="text-xs font-semibold">{formatVnd(row.gross)}</span>
                      </div>
                    </div>
                  </Link>
                  {showSettle && settle ? (
                    <div className="shrink-0 self-center">
                      <OtaSettleListButton
                        bookingId={row.id}
                        amount={settle.amount}
                        settled={settle.settled}
                        canSettle={settle.canSettle}
                        back={pageBack}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : (
          <Empty title="Không có khách OTA trong kỳ" text="Đổi tháng, quý, năm hoặc chọn một khoảng ngày." />
        )}
        <ListPager page={bounds.page} pages={bounds.pages} from={bounds.from} to={bounds.to} total={bounds.total} hrefFor={(page) => hrefFor({
          grain: query.grain,
          date: query.date,
          from: query.mode === "range" ? query.from : undefined,
          to: query.mode === "range" ? query.toInclusive : undefined,
          source: query.source,
          page,
        })} />
      </Card>
    </main>
  );
}

function shiftPeriod(grain: ReportGrain, from: string, direction: -1 | 1) {
  if (grain === "year") {
    const year = Number(from.slice(0, 4)) + direction;
    return `${year}-01-01`;
  }
  if (grain === "quarter") {
    const month = Number(from.slice(5, 7)) + direction * 3;
    const year = Number(from.slice(0, 4)) + Math.floor((month - 1) / 12);
    const next = ((month - 1) % 12 + 12) % 12 + 1;
    return `${year}-${String(next).padStart(2, "0")}-01`;
  }
  const month = Number(from.slice(5, 7)) + direction;
  const year = Number(from.slice(0, 4)) + Math.floor((month - 1) / 12);
  const next = ((month - 1) % 12 + 12) % 12 + 1;
  return `${year}-${String(next).padStart(2, "0")}-01`;
}
