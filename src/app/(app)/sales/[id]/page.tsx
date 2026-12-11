import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { addRoomsToBookingAction, checkinSaleAction, checkoutSaleAction } from "@/actions/sales";
import { BookingPaymentPanel } from "@/components/booking-payment";
import { AddBookingRoomsForm } from "@/components/sale-form";
import { BookingCancelActions } from "@/components/booking-cancel";
import { BookingRefundPanel } from "@/components/booking-refund";
import { PendingSubmit } from "@/components/pending-submit";
import { Card, Chip } from "@/components/ui";
import { getSession } from "@/lib/auth";
import { chartReturnHref, withChartReturn } from "@/lib/chart-return";
import { PAYMENT_METHOD_LABEL, SALE_ORIGIN_LABEL, SALE_SOURCE_LABEL, SALE_STATUS_LABEL } from "@/lib/constants";
import { formatDateLong, formatDateTime, todayVN } from "@/lib/datetime";
import { can } from "@/lib/permissions";
import { getRoomSale, getBooking, listRooms } from "@/lib/repos";
import { bookingDue, bookingInflowSplit, bookingPayMethods, bookingQuote, collectedSplit, depositRefundAllowed, discountLabel, formatVnd, guestCheckoutDue, isActiveSaleStatus, isOpsBookingCode, isOtaDebt, isOtaSource, otaMoneySplit, paidNote, primaryPaymentMethod, refundParts, refundReasonLabel, refundTotal, stayRefundOverpay, stayRefundable } from "@/lib/sales";
import type { SaleOrigin, SaleSource, SaleStatus } from "@/lib/types";

const STATUS_TONE: Record<SaleStatus, "ok" | "warn" | "danger" | "gold" | "neutral"> = {
  reserved: "gold",
  inhouse: "ok",
  departed: "neutral",
  cancelled: "danger",
  no_show: "warn",
};

export default async function SaleDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; from?: string }>;
}) {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "manageSales")) redirect("/more");
  const { id } = await params;
  const { error, from } = await searchParams;
  const chartBack = chartReturnHref(from);
  const [sale, rooms] = await Promise.all([getRoomSale(id), listRooms()]);
  if (!sale) notFound();
  const booking = await getBooking(sale.bookingKey);
  const today = todayVN();
  const canCheckin = sale.status === "reserved" && today >= sale.checkIn;
  const active = sale.status === "reserved" || sale.status === "inhouse";
  const otherActive = sale.peers.some((row) => isActiveSaleStatus(row.status));
  const hold = otherActive ? 0 : collectedSplit(sale.deposit || 0, sale.checkinPaid).hold;
  const canRefund = sale.status === "reserved" && hold > 0 && !isOtaSource(sale.source) && depositRefundAllowed(sale.checkIn, today);
  const refunds = refundParts(sale);
  const staySource = booking || sale;
  const alreadyRefunded = refundTotal(staySource);
  const stayRefundableAmount = stayRefundable(staySource.deposit || 0, alreadyRefunded);
  const canStayRefund = can(user.role, "cancelBooking") && sale.status === "departed" && !sale.peers.some((row) => row.status === "inhouse") && stayRefundableAmount > 0;
  const group = [sale, ...sale.peers].sort((a, b) => (a.room?.number || "").localeCompare(b.room?.number || ""));
  const booked = bookingQuote(group);
  const quote = booked.lines[group.findIndex((row) => row.id === sale.id)] || booked.lines[0];
  const sellable = rooms.filter((room) => room.opsStatus !== "ooo" || room.id === sale.roomId).sort((a, b) => a.number.localeCompare(b.number));
  const taken = new Set(group.map((row) => row.roomId));
  const extraRooms = sellable.filter((room) => !taken.has(room.id) && room.opsStatus !== "ooo");
  const ota = isOtaSource(sale.source);
  const otaDebt = isOtaDebt(sale.source, sale.otaPaymentMode);
  const inflow = booking?.transactions?.length ? bookingInflowSplit(booking.transactions) : null;
  const moneySplit = booking
    ? otaMoneySplit({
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
      })
    : null;
  const checkoutDue = booking
    ? guestCheckoutDue(booking.due, booking.source, booking.otaPaymentMode, {
        roomTotal: booking.roomTotal,
        extrasTotal: booking.extrasTotal,
        deposit: booking.deposit,
        refunded: booking.refundTotal,
        guestCollected: moneySplit?.guestCollected,
        otaCollected: moneySplit?.otaCollected,
      })
    : 0;
  const collectDue = otaDebt ? moneySplit?.guestDue || 0 : booking?.due || checkoutDue;
  const canCheckout = sale.status === "inhouse" && checkoutDue <= 0;

  return (
    <main className="space-y-3 px-3 py-4">
      <div>
        <Link href={chartBack || `/sales?date=${sale.checkIn}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-teal">
          ← Sơ đồ bán phòng
        </Link>
        <Link href={chartBack ? withChartReturn(`/sales/bookings/${sale.bookingKey}`, chartBack) : `/sales/bookings/${sale.bookingKey}`} className="ml-3 inline-flex min-h-11 items-center text-sm font-semibold text-teal">
          Đặt phòng
        </Link>
        <div className="mt-2 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">{sale.guestName}</h1>
            <p className="text-sm text-[#5c6665]">
              {group.map((row) => `P.${row.room?.number || "—"}`).join(" · ")}
              {sale.room?.type ? ` · ${sale.room.type}` : ""} · {SALE_SOURCE_LABEL[sale.source as SaleSource] || sale.source}
            </p>
            <p className="text-xs text-[#5c6665]">{SALE_ORIGIN_LABEL[(sale.origin as SaleOrigin) || "ops"]}</p>
          </div>
          <Chip tone={STATUS_TONE[sale.status as SaleStatus]}>{SALE_STATUS_LABEL[sale.status as SaleStatus]}</Chip>
        </div>
      </div>
      {error ? <p className="text-sm text-[#c23b3b]">{error}</p> : null}

      <Card>
        <p className="text-sm">
          {formatDateLong(sale.checkIn)} → {formatDateLong(sale.checkOut)} · {quote.nights} đêm
        </p>
        {sale.checkedInAt ? <p className="mt-1 text-sm text-[#1b7a4e]">Check in {formatDateTime(sale.checkedInAt)} · phòng có khách</p> : null}
        {sale.checkedOutAt ? <p className="mt-1 text-sm text-[#5c6665]">Check out {formatDateTime(sale.checkedOutAt)}</p> : null}
        <p className="mt-1 text-sm">
          {formatVnd(sale.rate)}/đêm · tạm tính {formatVnd(quote.subtotal)}
        </p>
        {quote.breakfastOff ? (
          <p className="mt-1 text-sm text-[#c47b12]">Không ăn sáng −{formatVnd(quote.breakfastOff)}</p>
        ) : null}
        {quote.discount ? (
          <p className="mt-1 text-sm text-[#1b7a4e]">
            Chiết khấu {discountLabel(sale.discountKind, sale.discountValue)} −{formatVnd(quote.discount)}
          </p>
        ) : null}
        {otaDebt ? null : <p className="mt-1 text-sm">{ota ? "Phải thu khi check-in" : "Phải thu"} {formatVnd(booking?.total ?? booked.total)}</p>}
        {booking && (booking.extrasTotal || otaDebt) ? (
          <p className="mt-1 text-xs text-[#5c6665]">
            Phòng {formatVnd(booking.roomTotal)}
            {booking.extrasTotal ? ` · phụ thu ${formatVnd(booking.extrasTotal)}` : ""}
          </p>
        ) : null}
        {otaDebt ? (
          <>
            <p className="mt-1 text-sm font-semibold">
              Công nợ OTA {formatVnd(moneySplit?.otaDue ?? booking?.roomTotal ?? booked.total)}
            </p>
            {booking?.extrasTotal ? (
              <>
                {moneySplit?.guestCollected ? (
                  <p className="mt-1 text-sm text-[#1b7a4e]">
                    Đã thu phụ thu {formatVnd(moneySplit.guestCollected)}
                    {paidNote(sale) ? ` · ${paidNote(sale)}` : ""}
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-[#c47b12]">Phụ thu chưa thu tại KS</p>
                )}
                <p className="mt-1 text-sm font-semibold">
                  {(moneySplit?.guestDue || 0) > 0
                    ? `Phụ thu còn thu ${formatVnd(moneySplit?.guestDue || 0)}`
                    : `Phụ thu đã thu đủ ${formatVnd(booking.extrasTotal)}`}
                </p>
              </>
            ) : null}
          </>
        ) : ota ? (
          <>
            <p className="mt-1 text-sm">Công nợ OTA {formatVnd(0)}</p>
            {sale.deposit ? (
              <p className="mt-1 text-sm text-[#1b7a4e]">
                Đã thu tại KS {formatVnd(sale.deposit)}
                {paidNote(sale) ? ` · ${paidNote(sale)}` : ""}
              </p>
            ) : (
              <p className="mt-1 text-sm text-[#c47b12]">Chưa thu tại KS</p>
            )}
            <p className="mt-1 text-sm font-semibold">
              Còn khách thanh toán {formatVnd(booking?.due ?? bookingDue(booked.total, sale.deposit || 0, alreadyRefunded))}
            </p>
          </>
        ) : (
          <>
            {sale.deposit ? (
              <p className="mt-1 text-sm text-[#1b7a4e]">
                Đã đặt cọc {formatVnd(sale.deposit)}
                {paidNote(sale) ? ` · ${paidNote(sale)}` : ""}
              </p>
            ) : (
              <p className="mt-1 text-sm text-[#c47b12]">Chưa đặt cọc</p>
            )}
            <p className="mt-1 text-sm font-semibold">Còn phải thu {formatVnd(booking?.due ?? bookingDue(booked.total, sale.deposit || 0, alreadyRefunded))}</p>
          </>
        )}
        {refunds.map((part) => (
          <p key={part.method} className="mt-1 text-sm font-semibold text-[#c23b3b]">
            {refundReasonLabel(sale.refundReason)} {formatVnd(part.amount)} từ {PAYMENT_METHOD_LABEL[part.method]}
          </p>
        ))}
        {sale.refundedAt && refunds.length ? (
          <p className="mt-1 text-xs text-[#5c6665]">Ngày hoàn {formatDateLong(sale.refundedAt)}</p>
        ) : null}
        {sale.guestPhone ? <p className="mt-1 text-sm">SĐT {sale.guestPhone}</p> : null}
        {sale.pmsCode ? <p className="mt-1 text-sm">{isOpsBookingCode(sale.pmsCode) ? "Mã Ops" : "PMS"} {sale.pmsCode}</p> : null}
        {sale.notes ? <p className="mt-2 text-sm text-[#5c6665]">{sale.notes}</p> : null}
        <p className="mt-1 text-sm">{sale.invoiceRequested ? "Yêu cầu xuất hóa đơn" : "Không xuất hóa đơn"}</p>
      </Card>

      <Link href={`/sales/bookings/${sale.bookingKey}/print`} className="cta-link w-full">
        In phiếu xác nhận đặt phòng
      </Link>

      {sale.peers.length ? (
        <Card>
          <h2 className="mb-2 font-bold">Cùng booking · {group.length} phòng</h2>
          <div className="space-y-2">
            {group.map((row) => (
              <Link
                key={row.id}
                href={chartBack ? withChartReturn(`/sales/${row.id}`, chartBack) : `/sales/${row.id}`}
                aria-current={row.id === sale.id ? "page" : undefined}
                className={`flex min-h-12 items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm ${row.id === sale.id ? "bg-[#e8f3f2]" : "bg-sand"}`}
              >
                <span className="font-semibold">
                  P.{row.room?.number || "—"} · {row.room?.type}
                </span>
                <Chip tone={STATUS_TONE[row.status as SaleStatus]}>{SALE_STATUS_LABEL[row.status as SaleStatus]}</Chip>
              </Link>
            ))}
          </div>
        </Card>
      ) : null}

      {active && extraRooms.length ? (
        <Card>
          <h2 className="mb-2 font-bold">Thêm phòng vào booking</h2>
          <p className="mb-2 text-xs text-[#5c6665]">Giữ nguyên khách, ngày, nền tảng. Giá theo bảng hạng phòng thêm.</p>
          <AddBookingRoomsForm action={addRoomsToBookingAction} rooms={extraRooms} saleId={sale.id} />
        </Card>
      ) : null}

      {canCheckin || sale.status === "inhouse" ? (
        <Card className="space-y-2">
          <h2 className="font-bold">Nhận / trả phòng</h2>
          {canCheckin ? (
            <form action={checkinSaleAction}>
              <input type="hidden" name="id" value={sale.id} />
              <PendingSubmit className="w-full" pendingLabel="Đang nhận phòng...">Nhận phòng</PendingSubmit>
            </form>
          ) : null}
          {collectDue > 0 ? (
            <BookingPaymentPanel
              bookingId={sale.bookingKey}
              deposit={otaDebt ? moneySplit?.guestCollected || 0 : booking?.deposit || sale.deposit || 0}
              due={collectDue}
              cashPaid={booking?.cashPaid || sale.cashPaid}
              transferPaid={booking?.transferPaid || sale.transferPaid}
              companyPaid={booking?.companyPaid || sale.companyPaid}
            />
          ) : null}
          {sale.status === "inhouse" ? (
            canCheckout ? (
              <form action={checkoutSaleAction}>
                <input type="hidden" name="id" value={sale.id} />
                <PendingSubmit className="w-full" variant="gold" pendingLabel="Đang trả phòng...">Trả phòng</PendingSubmit>
              </form>
            ) : (
              <p className="text-sm text-[#c47b12]">Chưa thu đủ, chưa trả phòng được.</p>
            )
          ) : null}
        </Card>
      ) : null}

      {active && can(user.role, "cancelBooking") ? (
        <BookingCancelActions
          kind="sale"
          id={sale.id}
          guestName={sale.guestName}
          deposit={hold}
          canNoShow={sale.status === "reserved"}
          canRefund={canRefund}
          ota={isOtaSource(sale.source)}
          accountLabel={PAYMENT_METHOD_LABEL[bookingPayMethods(sale).deposit]}
          variant="block"
        />
      ) : null}

      {canStayRefund ? (
        <Card>
          <BookingRefundPanel
            bookingId={sale.bookingKey}
            collected={staySource.deposit || 0}
            refunded={alreadyRefunded}
            refundable={stayRefundableAmount}
            overpay={stayRefundOverpay(staySource.deposit || 0, alreadyRefunded, booking?.total ?? booked.total)}
            roomTotal={booking?.roomTotal ?? booked.total}
            nights={booking?.nights ?? quote.nights}
            defaultMethod={primaryPaymentMethod(staySource)}
            back={`/sales/${sale.id}`}
          />
        </Card>
      ) : null}

      {active ? (
        <Link href={chartBack ? withChartReturn(`/sales/bookings/${sale.bookingKey}`, chartBack) : `/sales/bookings/${sale.bookingKey}`} className="cta-link w-full">
          {otaDebt ? "Sửa phòng · chiết khấu" : "Sửa phòng · cọc · chiết khấu"}
        </Link>
      ) : null}
    </main>
  );
}
