import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { addRoomsToBookingAction, updateBookingAction } from "@/actions/sales";
import { AddBookingRoomsForm, BookingForm } from "@/components/sale-form";
import { BookingCancelActions } from "@/components/booking-cancel";
import { BookingApprovals } from "@/components/booking-approvals";
import { BookingExtrasPanel } from "@/components/booking-extras";
import { BookingOtaSettlePanel } from "@/components/booking-ota-settle";
import { BookingPaymentPanel } from "@/components/booking-payment";
import { BookingRefundPanel } from "@/components/booking-refund";
import { BookingDepositEdit } from "@/components/booking-deposit-edit";
import { BookingTransactionList } from "@/components/booking-transactions";
import { BookingRoomList } from "@/components/booking-room-list";
import { BookingLog } from "@/components/booking-log";
import { BookingLifeChips, BookingLifecycleBar } from "@/components/booking-lifecycle";
import { Card, Fold } from "@/components/ui";
import { getSession } from "@/lib/auth";
import { chartReturnHref, withChartReturn } from "@/lib/chart-return";
import { PAYMENT_METHOD_LABEL, SALE_ORIGIN_LABEL, SALE_SOURCE_LABEL } from "@/lib/constants";
import { formatDateLong, todayVN } from "@/lib/datetime";
import { extraDetail } from "@/lib/extras";
import { maskName, maskPhone } from "@/lib/mask";
import { can, canReviewBookingRequest } from "@/lib/permissions";
import { getBooking, listBookingChangeRequests, listBookingLogs, listRoomBusyRanges, listRooms, listRoomTypes, listSaleExtraTypes } from "@/lib/repos";
import { alignQuoteTotal, billableSaleRows, bookingCollectedLines, bookingInflowSplit, bookingLifecycle, bookingPayMethods, bookingQuote, canSettleOtaDebt, collectedSplit, commissionAmount, depositRefundAllowed, formatVnd, guestCheckoutDue, isActiveSaleStatus, isOpsBookingCode, isOtaDebt, isOtaSource, otaMoneySplit, paidNote, parkingLabel, primaryPaymentMethod, refundParts, refundReasonLabel, refundTotal, stayRefundOverpay, stayRefundable } from "@/lib/sales";
import type { BookingCollectedLine } from "@/lib/sales";
import type { PaymentMethod, SaleOrigin, SaleSource } from "@/lib/types";

function CollectedLineList({ lines }: { lines: BookingCollectedLine[] }) {
  return lines.map((row) => (
    <p key={row.key} className="mt-1 text-sm text-[#1b7a4e]">
      {row.label} {formatVnd(row.amount)} · {PAYMENT_METHOD_LABEL[row.method]}
    </p>
  ));
}

export default async function BookingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; approval?: string; from?: string }>;
}) {
  const user = await getSession();
  if (!user) redirect("/login");
  const manage = can(user.role, "manageSales");
  if (!manage && !can(user.role, "viewBookings")) redirect("/more");
  const showPii = can(user.role, "viewGuestPii");
  const { id } = await params;
  const { error, approval, from } = await searchParams;
  const chartBack = chartReturnHref(from);
  const [booking, rooms, types, busyRanges, extraTypes, logs, approvals] = await Promise.all([
    getBooking(id),
    listRooms(),
    listRoomTypes(),
    listRoomBusyRanges(),
    listSaleExtraTypes(),
    listBookingLogs(id),
    listBookingChangeRequests(id),
  ]);
  if (!booking) notFound();
  const guestName = showPii ? booking.guestName : maskName(booking.guestName, user.role);
  const guestPhone = booking.guestPhone ? (showPii ? booking.guestPhone : maskPhone(booking.guestPhone, user.role)) : "";
  const today = todayVN();
  const activeRooms = booking.rooms.filter((row) => isActiveSaleStatus(row.status));
  const listedRooms = billableSaleRows(booking.rooms);
  const taken = new Set(activeRooms.map((row) => row.roomId));
  const extraRooms = rooms.filter((room) => !taken.has(room.id) && room.opsStatus !== "ooo").sort((a, b) => a.number.localeCompare(b.number));
  const firstActive = activeRooms[0];
  const booked = bookingQuote(listedRooms);
  const ota = isOtaSource(booking.source);
  const quoteLines = ota && booking.roomTotal !== booked.total ? alignQuoteTotal(booked.lines, booking.roomTotal) : booked.lines;
  const canNoShow = Boolean(activeRooms.length) && activeRooms.every((row) => row.status === "reserved");
  const readyIn = activeRooms.filter((row) => row.status === "reserved" && today >= row.checkIn);
  const staying = activeRooms.filter((row) => row.status === "inhouse");
  const otaDebt = isOtaDebt(booking.source, booking.otaPaymentMode);
  const inflow = booking.transactions?.length ? bookingInflowSplit(booking.transactions) : null;
  const moneySplit = otaMoneySplit({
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
  const collectDue = otaDebt ? moneySplit.guestDue : booking.due;
  const life = bookingLifecycle(booking);
  const paidSplit = collectedSplit(booking.deposit, booking.checkinPaid);
  const payMethods = bookingPayMethods(booking);
  const earliestIn = activeRooms.reduce((min, row) => (row.checkIn < min ? row.checkIn : min), activeRooms[0]?.checkIn || booking.checkIn);
  const checkedIn = booking.rooms.some((row) => row.status === "inhouse");
  const canRefund = !checkedIn && paidSplit.hold > 0 && !isOtaSource(booking.source) && depositRefundAllowed(earliestIn, today);
  const refunds = refundParts(booking);
  const alreadyRefunded = refundTotal(booking);
  const stayRefundableAmount = stayRefundable(booking.deposit, alreadyRefunded);
  const canStayRefund = can(user.role, "cancelBooking") && !checkedIn && booking.rooms.some((row) => row.status === "departed") && stayRefundableAmount > 0;
  const canEditDeposit = can(user.role, "editBookingDeposit");
  const depositTxs = (booking.transactions || []).filter((row) => row.kind === "deposit" && row.amount > 0);
  const depositMethodRaw = depositTxs.length === 1 ? depositTxs[0].method : payMethods.deposit;
  const depositMethod: PaymentMethod =
    depositMethodRaw === "cash" || depositMethodRaw === "company" || depositMethodRaw === "personal"
      ? depositMethodRaw
      : payMethods.deposit;
  const editDepositOnRows = canEditDeposit;
  const holdSuffix = ` · ${PAYMENT_METHOD_LABEL[depositMethod]}`;
  const checkinSuffix = ` · ${PAYMENT_METHOD_LABEL[payMethods.checkin]}`;
  const collectedLines = (booking.transactions || []).length
    ? bookingCollectedLines(booking.transactions || [], { depositLabel: ota ? "Đặt cọc" : "Đã đặt cọc" })
    : null;
  const busy = busyRanges.filter((row) => !activeRooms.some((sale) => sale.roomId === row.roomId && sale.checkIn === row.checkIn && sale.checkOut === row.checkOut));

  return (
    <main className="booking-desk space-y-3 px-3 py-4 md:space-y-4">
      <div>
        <div className="flex items-center justify-between gap-3">
          <Link href={chartBack || "/sales/bookings"} className="inline-flex min-h-11 items-center text-sm font-semibold text-teal">
            {chartBack ? "← Sơ đồ phòng" : "← Đặt phòng"}
          </Link>
          <div className="flex items-center gap-3">
            {manage ? (
              <Link href={`/sales/bookings/${booking.id}/print`} className="inline-flex min-h-11 items-center text-sm font-semibold text-teal">
                In xác nhận
              </Link>
            ) : null}
            <Link href={chartBack || `/sales?date=${booking.checkIn}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-teal">
              Sơ đồ
            </Link>
          </div>
        </div>
        <div className="mt-2 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold">{guestName}</h1>
            <p className="text-sm text-[#5c6665]">
              {booking.roomCount} phòng · {booking.roomLabel}
            </p>
            <p className="text-xs text-[#5c6665]">
              {SALE_SOURCE_LABEL[booking.source as SaleSource] || booking.source} · {SALE_ORIGIN_LABEL[(booking.origin as SaleOrigin) || "ops"]}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1">
            <BookingLifeChips life={life} />
          </div>
        </div>
        <BookingLifecycleBar life={life} />
      </div>
      {error ? <p className="text-sm text-[#c23b3b]">{error}</p> : null}
      {approval === "requested" ? (
        <p className="rounded-xl bg-[#fff1d6] px-3 py-2 text-sm font-semibold text-[#9a5b00]">
          Đã gửi quản lý duyệt. Booking chưa thay đổi.
        </p>
      ) : approval === "approved" ? (
        <p className="rounded-xl bg-[#e4f5eb] px-3 py-2 text-sm font-semibold text-[#1b7a4e]">
          Đã duyệt và áp dụng thay đổi vào booking.
        </p>
      ) : approval === "rejected" ? (
        <p className="rounded-xl bg-[#fde8e8] px-3 py-2 text-sm font-semibold text-[#c23b3b]">
          Đã từ chối đề nghị thay đổi.
        </p>
      ) : null}

      {manage ? (
        <BookingApprovals
          rows={approvals.map((row) => ({
            ...row,
            canApprove: canReviewBookingRequest(user.role, row.requestedByRole),
          }))}
        />
      ) : null}

      <div className="booking-desk-grid space-y-3 md:space-y-0">
        <aside className="booking-desk-side space-y-3">
          <Card>
            <p className="text-sm">
              {formatDateLong(booking.checkIn)} → {formatDateLong(booking.checkOut)} · {booking.nights} đêm
            </p>
            <p className="mt-1 text-sm">
              {booking.adults} NL{booking.children ? ` · ${booking.children} TE` : ""} ở
              {` · ăn sáng ${booking.breakfastAdults} NL${booking.breakfastChildren ? ` · ${booking.breakfastChildren} TE` : ""}`}
              {parkingLabel(booking.cars, booking.bikes) !== "—" ? ` · ${parkingLabel(booking.cars, booking.bikes)}` : ""} · tạm tính {formatVnd(booking.subtotal)}
            </p>
            {booking.breakfastOff ? (
              <p className="mt-1 text-sm text-[#c47b12]">Không ăn sáng −{formatVnd(booking.breakfastOff)}</p>
            ) : null}
            {booking.discount ? (
              <p className="mt-1 text-sm text-[#1b7a4e]">Chiết khấu −{formatVnd(booking.discount)}</p>
            ) : null}
            {ota ? (
              <p className="mt-1 text-sm text-[#c47b12]">
                Hoa hồng trên tiền phòng{" "}
                {booking.otaCommissionKind === "amount"
                  ? formatVnd(commissionAmount(booking.roomTotal, "amount", booking.otaCommissionValue))
                  : `${booking.otaCommissionValue || booking.otaCommissionPercent || 0}% · ${formatVnd(commissionAmount(booking.roomTotal, "percent", booking.otaCommissionValue || booking.otaCommissionPercent))}`}
              </p>
            ) : null}
            {otaDebt ? null : <p className="mt-1 text-sm">{ota ? "Phải thu khi check-in" : "Phải thu"} {formatVnd(booking.total)}</p>}
            {booking.extrasTotal || otaDebt ? (
              <p className="mt-1 text-sm">
                Phòng {formatVnd(booking.roomTotal)}
                {booking.extrasTotal ? ` · phụ thu ${formatVnd(booking.extrasTotal)}` : ""}
              </p>
            ) : null}
            {booking.extras.map((row) => (
              <p key={row.id} className="mt-1 text-xs text-[#5c6665]">
                {row.name}
                {extraDetail(row, booking.nights) ? ` · ${extraDetail(row, booking.nights)}` : ""} · {formatVnd(row.amount)}
              </p>
            ))}
            {otaDebt ? (
              <>
                <p className="mt-1 text-sm font-semibold">Công nợ OTA {formatVnd(moneySplit.otaDue)}</p>
                {booking.extrasTotal ? (
                  <>
                    {moneySplit.guestCollected ? (
                      <p className="mt-1 text-sm text-[#1b7a4e]">
                        Đã thu phụ thu {formatVnd(moneySplit.guestCollected)}
                        {paidNote(booking) ? ` · ${paidNote(booking)}` : ""}
                      </p>
                    ) : (
                      <p className="mt-1 text-sm text-[#c47b12]">Phụ thu chưa thu tại KS</p>
                    )}
                    <p className="mt-1 text-sm font-semibold">
                      {moneySplit.guestDue > 0
                        ? `Phụ thu còn thu ${formatVnd(moneySplit.guestDue)}`
                        : `Phụ thu đã thu đủ ${formatVnd(booking.extrasTotal)}`}
                    </p>
                    <p className="mt-1 text-xs text-[#5c6665]">Phụ thu thu tiền mặt / CK cá nhân / CK công ty — không gộp vào công nợ OTA.</p>
                  </>
                ) : null}
              </>
            ) : ota ? (
              <>
                <p className="mt-1 text-sm">Công nợ OTA {formatVnd(0)}</p>
                {collectedLines ? (
                  <>
                    <CollectedLineList lines={collectedLines} />
                    {!collectedLines.length ? <p className="mt-1 text-sm text-[#c47b12]">Chưa thu tại KS</p> : null}
                  </>
                ) : (
                  <>
                    {paidSplit.hold ? (
                      <p className="mt-1 text-sm text-[#1b7a4e]">
                        Đặt cọc {formatVnd(paidSplit.hold)}
                        {holdSuffix}
                      </p>
                    ) : null}
                    {paidSplit.checkin ? (
                      <p className="mt-1 text-sm text-[#1b7a4e]">Thu đủ khi check-in {formatVnd(paidSplit.checkin)}{checkinSuffix}</p>
                    ) : null}
                    {!paidSplit.total ? <p className="mt-1 text-sm text-[#c47b12]">Chưa thu tại KS</p> : null}
                  </>
                )}
                <p className="mt-1 text-sm font-semibold">Còn khách thanh toán {formatVnd(booking.due)}</p>
              </>
            ) : (
              <>
                {collectedLines ? (
                  <>
                    {collectedLines.some((row) => row.key.startsWith("deposit:")) ? (
                      <CollectedLineList lines={collectedLines.filter((row) => row.key.startsWith("deposit:"))} />
                    ) : (
                      <p className="mt-1 text-sm text-[#c47b12]">Chưa đặt cọc</p>
                    )}
                    <CollectedLineList lines={collectedLines.filter((row) => !row.key.startsWith("deposit:"))} />
                  </>
                ) : (
                  <>
                    {paidSplit.hold ? (
                      <p className="mt-1 text-sm text-[#1b7a4e]">
                        Đã đặt cọc {formatVnd(paidSplit.hold)}
                        {holdSuffix}
                      </p>
                    ) : (
                      <p className="mt-1 text-sm text-[#c47b12]">Chưa đặt cọc</p>
                    )}
                    {paidSplit.checkin ? (
                      <p className="mt-1 text-sm text-[#1b7a4e]">Thu đủ khi check-in {formatVnd(paidSplit.checkin)}{checkinSuffix}</p>
                    ) : null}
                  </>
                )}
                <p className="mt-1 text-sm font-semibold">Còn phải thu {formatVnd(booking.due)}</p>
              </>
            )}
            {canEditDeposit && !otaDebt && !depositTxs.length ? (
              <BookingDepositEdit bookingId={booking.id} amount={paidSplit.hold} method={depositMethod} />
            ) : null}
            {refunds.map((part) => (
              <p key={part.method} className="mt-1 text-sm font-semibold text-[#c23b3b]">
                {refundReasonLabel(booking.refundReason)} {formatVnd(part.amount)} từ {PAYMENT_METHOD_LABEL[part.method]}
              </p>
            ))}
            {booking.refundedAt && refunds.length ? (
              <p className="mt-1 text-xs text-[#5c6665]">Ngày hoàn {formatDateLong(booking.refundedAt)}</p>
            ) : null}
            {guestPhone ? <p className="mt-1 text-sm">SĐT {guestPhone}</p> : null}
            {booking.pmsCode ? (
              <p className="mt-1 text-sm">
                {isOpsBookingCode(booking.pmsCode) ? "Mã Ops" : "PMS"} {booking.pmsCode}
              </p>
            ) : null}
            {booking.notes ? <p className="mt-2 text-sm text-[#5c6665]">{booking.notes}</p> : null}
            {booking.sourceEmailImage || booking.sourceEmail ? (
              <div className="mt-3">
                <Fold title="Email gốc OTA">
                  {booking.sourceEmailImage ? (
                    <img
                      src={`data:image/jpeg;base64,${booking.sourceEmailImage}`}
                      alt="Screenshot email OTA"
                      className="mx-auto max-h-[70vh] w-auto max-w-full rounded-lg border border-line"
                    />
                  ) : null}
                  {booking.sourceEmail ? (
                    <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs text-[#5c6665]">{booking.sourceEmail}</pre>
                  ) : null}
                </Fold>
              </div>
            ) : null}
            {booking.cancelSourceEmailImage || booking.cancelSourceEmail ? (
              <div className="mt-3">
                <Fold title="Email huỷ OTA">
                  {booking.cancelSourceEmailImage ? (
                    <img
                      src={`data:image/jpeg;base64,${booking.cancelSourceEmailImage}`}
                      alt="Screenshot email huỷ OTA"
                      className="mx-auto max-h-[70vh] w-auto max-w-full rounded-lg border border-line"
                    />
                  ) : null}
                  {booking.cancelSourceEmail ? (
                    <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs text-[#5c6665]">{booking.cancelSourceEmail}</pre>
                  ) : null}
                </Fold>
              </div>
            ) : null}
            <p className="mt-1 text-sm">{booking.invoiceRequested ? "Yêu cầu xuất hóa đơn" : "Không xuất hóa đơn"}</p>
            <div className="mt-3 border-t border-line pt-3">
              <p className="mb-2 text-xs font-semibold text-[#5c6665]">Giao dịch</p>
              <BookingTransactionList rows={booking.transactions || []} bookingId={booking.id} editDeposit={editDepositOnRows} />
            </div>
            {manage && collectDue > 0 ? (
              <div className="mt-3 border-t border-line pt-3">
                <p className="mb-2 text-xs font-semibold text-[#5c6665]">{otaDebt ? "Thu phụ thu tại KS" : "Thanh toán"}</p>
                <BookingPaymentPanel
                  bookingId={booking.id}
                  deposit={otaDebt ? moneySplit.guestCollected : booking.deposit}
                  due={collectDue}
                  cashPaid={booking.cashPaid}
                  transferPaid={booking.transferPaid}
                  companyPaid={booking.companyPaid}
                />
              </div>
            ) : null}
            {manage && otaDebt ? (
              <div className="mt-3 border-t border-line pt-3">
                <BookingOtaSettlePanel
                  bookingId={booking.id}
                  amount={canSettleOtaDebt(booking) ? moneySplit.otaDue : 0}
                  settledAt={booking.transactions?.find((row) => row.kind === "ota")?.paidAt || null}
                />
              </div>
            ) : null}
            {canStayRefund ? (
              <div className="mt-3 border-t border-line pt-3">
                <BookingRefundPanel
                  bookingId={booking.id}
                  collected={booking.deposit}
                  refunded={alreadyRefunded}
                  refundable={stayRefundableAmount}
                  overpay={stayRefundOverpay(booking.deposit, alreadyRefunded, booking.total)}
                  roomTotal={booking.roomTotal}
                  nights={booking.nights}
                  defaultMethod={primaryPaymentMethod(booking)}
                />
              </div>
            ) : null}
            {manage && (readyIn.length || staying.length) ? (
              <div className="mt-3 space-y-2 border-t border-line pt-3">
                <p className="text-xs text-[#5c6665]">Check in và check out nằm trên từng phòng.</p>
                {[...readyIn, ...staying].map((row) => (
                  <Link key={row.id} href={chartBack ? withChartReturn(`/sales/${row.id}`, chartBack) : `/sales/${row.id}`} className="cta-link w-full">
                    P.{row.room?.number || "—"} · Nhận / trả phòng
                  </Link>
                ))}
              </div>
            ) : null}
          </Card>

          {firstActive && can(user.role, "cancelBooking") ? (
            <BookingCancelActions
              kind="booking"
              id={booking.id}
              guestName={booking.guestName}
              deposit={paidSplit.hold}
              canNoShow={canNoShow}
              canRefund={canRefund}
              ota={isOtaSource(booking.source)}
              accountLabel={PAYMENT_METHOD_LABEL[depositMethod]}
            />
          ) : null}
        </aside>

        <div className="booking-desk-main space-y-3">
          <Card>
            <h2 className="mb-1 font-bold">Phòng trong booking</h2>
            <p className="mb-3 text-xs text-[#5c6665]">Check in khi khách đến, check out khi khách đi. Hệ thống ghi giờ và chuyển phòng sang có khách.</p>
            <BookingRoomList
              rooms={listedRooms}
              quotes={quoteLines}
              today={today}
              bookingId={booking.id}
              readOnly={!manage}
              canReopen={user.role === "manager"}
              checkoutDue={guestCheckoutDue(booking.due, booking.source, booking.otaPaymentMode, {
                roomTotal: booking.roomTotal,
                extrasTotal: booking.extrasTotal,
                deposit: booking.deposit,
                refunded: booking.refundTotal,
                guestCollected: moneySplit.guestCollected,
                otaCollected: moneySplit.otaCollected,
              })}
              ota={otaDebt}
              otaHotel={ota && !otaDebt}
              totals={{
                roomTotal: booking.roomTotal,
                discount: booking.discount,
                breakfastOff: booking.breakfastOff,
                extrasTotal: booking.extrasTotal,
                refundKeep: booking.refundKeep,
                refunded: alreadyRefunded,
                total: booking.total,
                deposit: booking.deposit,
                due: otaDebt ? moneySplit.otaDue : booking.due,
              }}
            />
          </Card>

          <Card>
            <h2 className="mb-1 font-bold">Nhật ký</h2>
            <p className="mb-3 text-xs text-[#5c6665]">Ai tạo, ai sửa, sửa gì, lúc nào.</p>
            <BookingLog
              rows={logs}
              maskPii={!showPii}
              rooms={Object.fromEntries(rooms.map((room) => [room.id, room.number]))}
            />
          </Card>

          {manage && firstActive ? (
            <Fold title="Dịch vụ / phụ thu" hint={booking.extras.length ? `${booking.extras.length}` : undefined}>
              {user.role !== "manager" ? (
                <p className="mb-3 rounded-xl bg-[#fff1d6] px-3 py-2 text-xs font-semibold text-[#9a5b00]">
                  {user.role === "reception_lead"
                    ? "Thêm hoặc xóa phụ thu sẽ gửi quản lý duyệt trước khi áp dụng."
                    : "Thêm hoặc xóa phụ thu sẽ gửi trưởng lễ tân hoặc quản lý duyệt trước khi áp dụng."}
                </p>
              ) : null}
              <BookingExtrasPanel
                bookingId={booking.id}
                nights={booking.nights}
                types={extraTypes.filter((row) => row.active)}
                extras={booking.extras}
              />
            </Fold>
          ) : null}

          {manage && firstActive && extraRooms.length ? (
            <Fold title="Thêm phòng">
              <p className="mb-2 text-xs text-[#5c6665]">Giữ nguyên khách, ngày, nền tảng. Giá theo bảng hạng phòng thêm.</p>
              {user.role !== "manager" ? (
                <p className="mb-3 text-xs font-semibold text-[#9a5b00]">
                  {user.role === "reception_lead" ? "Thêm phòng cần quản lý duyệt." : "Thêm phòng cần trưởng lễ tân hoặc quản lý duyệt."}
                </p>
              ) : null}
              <AddBookingRoomsForm action={addRoomsToBookingAction} rooms={extraRooms} types={types} saleId={firstActive.id} />
            </Fold>
          ) : null}

          {manage && firstActive ? (
            <Fold title="Sửa booking">
              <p className="mb-2 text-xs text-[#5c6665]">Sửa tên, SĐT, kênh. Số người lớn theo từng phòng, mặc định bằng hạng phòng và chỉ giảm được. Đổi sang phòng bất kỳ hạng nào. Xóa bớt phòng, giữ ít nhất một phòng.</p>
              {user.role !== "manager" && !can(user.role, "reassignBookingRoom") ? (
                <p className="mb-3 rounded-xl bg-[#fff1d6] px-3 py-2 text-xs font-semibold text-[#9a5b00]">
                  Đổi ngày, phòng, xóa phòng, ăn sáng, chiết khấu hoặc hoa hồng OTA sẽ gửi trưởng lễ tân hoặc quản lý duyệt. Booking chỉ đổi sau khi được duyệt. Giá bán, hoa hồng và khoản thu chỉ quản lý sửa.
                </p>
              ) : null}
              {can(user.role, "reassignBookingRoom") && user.role !== "manager" ? (
                <p className="mb-3 rounded-xl bg-[#fff1d6] px-3 py-2 text-xs font-semibold text-[#9a5b00]">
                  Đổi phòng, giá bán và hoa hồng áp dụng ngay. Đổi ngày, xóa phòng, ăn sáng, chiết khấu, phụ thu hoặc khoản thu vẫn gửi quản lý duyệt.
                </p>
              ) : null}
              <BookingForm
                action={updateBookingAction}
                lines={activeRooms.map((row) => ({
                  saleId: row.id,
                  roomId: row.roomId,
                  number: row.room?.number || "—",
                  type: row.room?.type || "",
                  rate: row.rate,
                  checkIn: row.checkIn,
                  checkOut: row.checkOut,
                  breakfast: row.breakfast !== false,
                  adults: row.adults,
                  children: row.children,
                  discountKind: row.discountKind,
                  discountValue: row.discountValue,
                  status: row.status,
                }))}
                rooms={rooms}
                types={types}
                busy={busy}
                extras={booking.extras}
                requiresApproval={user.role !== "manager"}
                approvalNote={
                  user.role === "reception_lead"
                    ? "Booking chỉ đổi sau khi quản lý duyệt."
                    : "Booking chỉ đổi sau khi trưởng lễ tân hoặc quản lý duyệt."
                }
                directRoom={can(user.role, "reassignBookingRoom")}
                directPrice={can(user.role, "editBookingPrice")}
                lockMoney
                canEditPrice={can(user.role, "editBookingPrice")}
                defaults={{
                  bookingId: booking.id,
                  guestName: booking.guestName,
                  guestPhone: booking.guestPhone || "",
                  source: booking.source,
                  otaPaymentMode: booking.otaPaymentMode,
                  otaCommissionKind: booking.otaCommissionKind,
                  otaCommissionValue: booking.otaCommissionValue,
                  otaCommissionPercent: booking.otaCommissionPercent,
                  invoiceRequested: booking.invoiceRequested,
                  adults: booking.adults,
                  children: booking.children,
                  breakfastAdults: booking.breakfastAdults,
                  breakfastChildren: booking.breakfastChildren,
                  cars: booking.cars,
                  bikes: booking.bikes,
                  deposit: booking.deposit,
                  checkinPaid: booking.checkinPaid,
                  checkinMethod: booking.checkinMethod,
                  cashPaid: booking.cashPaid,
                  transferPaid: booking.transferPaid,
                  companyPaid: booking.companyPaid,
                  notes: booking.notes || "",
                  roomTotal: booking.roomTotal,
                }}
              />
            </Fold>
          ) : null}
        </div>
      </div>
    </main>
  );
}
