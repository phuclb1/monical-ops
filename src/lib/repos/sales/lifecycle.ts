import { and, eq, inArray, or } from "drizzle-orm";
import { getDb } from "@/db";
import * as t from "@/db/schema";
import { nowISO, todayVN } from "../../datetime";
import { can } from "../../permissions";
import { PAYMENT_METHOD_LABEL } from "../../constants";
import { addRefundSplit, bookingInflowSplit, bookingPayMethods, canSettleOtaDebt, collectedSplit, collectionEditPlan, depositEditPlan, depositMethodOf, depositRefundSplit, formatVnd, guestCheckoutDue, isActiveSaleStatus, isInflowTxKind, isOtaDebt, isOtaSource, otaCancelKeepsRevenue, otaMoneySplit, paidFromParts, parsePaymentMethod, parseStayRefundReason, refundSplitFromMethod, refundTotal, salePaid, saleStatusToStay, stayRefundable, STAY_REFUND_REASON_LABEL } from "../../sales";
import type { SaleStatus, SessionUser } from "../../types";
import { audit } from "../audit";
import { bookingCheckinPaidReady } from "../../zalo-templates";
import { dispatchBookingZalo, dispatchCheckinPaidZalo } from "../../zalo-notify";
import { notifyBookingChange } from "./notify";
import { syncBookingMoney } from "./money-sync";
import { getBooking } from "./queries";
import { applySaleRoomState } from "./stay";
import { insertBookingTransaction } from "./transactions";

function bookingOtaSplit(booking: NonNullable<Awaited<ReturnType<typeof getBooking>>>) {
  const inflow = booking.transactions?.length ? bookingInflowSplit(booking.transactions) : null;
  return otaMoneySplit({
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
}

export async function recordBookingPayment(
  user: SessionUser,
  bookingId: string,
  data: { amount?: number; settle?: boolean; paymentMethod?: string; paidAt?: string; note?: string; photo?: string },
) {
  const booking = await getBooking(bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  const split = bookingOtaSplit(booking);
  const due = isOtaDebt(booking.source, booking.otaPaymentMode) ? split.guestDue : Math.max(0, Math.round(booking.due || 0));
  if (due <= 0) {
    throw new Error(isOtaDebt(booking.source, booking.otaPaymentMode) ? "Phụ thu đã thu đủ" : "Booking đã thu đủ");
  }
  const amount = Math.max(0, Math.round(data.amount || 0));
  const added = data.settle || !amount ? due : Math.min(amount, due);
  const method = parsePaymentMethod(data.paymentMethod);
  const tx = await insertBookingTransaction(user, booking.id, {
    kind: "payment",
    amount: added,
    method,
    paidAt: data.paidAt,
    note: data.note,
    photo: data.photo,
  });
  await audit(user.id, "booking_tx", tx.id, "create", null, { bookingId: booking.id, kind: "payment", amount: added, method });
  await syncBookingMoney(booking.id);
  await dispatchCheckinPaidZalo(user.id, booking.id, bookingCheckinPaidReady(booking)).catch((error) => console.error("zalo booking", error));
  return booking.id;
}

export async function updateBookingDeposit(
  user: SessionUser,
  bookingId: string,
  data: { txId?: string; amount?: number; paymentMethod?: string },
) {
  if (!can(user.role, "editBookingDeposit")) throw new Error("Chỉ quản lý sửa khoản thu");
  const booking = await getBooking(bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  const wasPaid = bookingCheckinPaidReady(booking);
  const paidSplit = collectedSplit(salePaid(booking).deposit, booking.checkinPaid);
  const methods = bookingPayMethods(booking);
  const method = parsePaymentMethod(data.paymentMethod || methods.deposit);
  const named = data.txId ? (booking.transactions || []).find((row) => row.id === data.txId) : undefined;
  if (data.txId && named && isInflowTxKind(named.kind)) {
    const plan = collectionEditPlan({
      transactions: booking.transactions || [],
      txId: data.txId,
      amount: data.amount || 0,
      refunded: refundTotal(booking),
    });
    if (!plan.ok) throw new Error(plan.message);
    const currentMethod = parsePaymentMethod(named.method);
    if (plan.op === "update" && plan.amount === named.amount && method === currentMethod) return booking.id;
    const db = await getDb();
    if (plan.op === "delete") {
      await db.delete(t.bookingTransactions).where(eq(t.bookingTransactions.id, named.id));
    } else {
      await db.update(t.bookingTransactions).set({ amount: plan.amount, method }).where(eq(t.bookingTransactions.id, named.id));
    }
    await finishDepositEdit(
      user,
      booking,
      wasPaid,
      { deposit: named.amount, paymentMethod: currentMethod },
      plan.amount ? { deposit: plan.amount, paymentMethod: method } : { deposit: 0 },
      named.kind === "deposit" ? "Sửa cọc" : "Sửa khoản thu",
    );
    return booking.id;
  }
  const plan = depositEditPlan({
    transactions: booking.transactions || [],
    txId: data.txId,
    amount: data.amount || 0,
    otaDebt: isOtaDebt(booking.source, booking.otaPaymentMode),
    checkinPaid: paidSplit.checkin,
    refunded: refundTotal(booking),
  });
  if (!plan.ok) throw new Error(plan.message);
  if (plan.op === "noop") return booking.id;

  const db = await getDb();
  if (plan.op === "columns") {
    if (plan.amount === paidSplit.hold && (!plan.amount || method === methods.deposit)) return booking.id;
    const next = paidFromParts(plan.amount, method, paidSplit.checkin, methods.checkin);
    const now = nowISO();
    const patch = {
      deposit: next.deposit,
      cashPaid: next.cashPaid,
      transferPaid: next.transferPaid,
      companyPaid: next.companyPaid,
      updatedAt: now,
      updatedBy: user.id,
    };
    for (const row of booking.rooms) {
      await db.update(t.roomSales).set(patch).where(eq(t.roomSales.id, row.id));
    }
    await finishDepositEdit(
      user,
      booking,
      wasPaid,
      paidSplit.hold ? { deposit: paidSplit.hold, paymentMethod: methods.deposit } : { deposit: 0 },
      plan.amount ? { deposit: plan.amount, paymentMethod: method } : { deposit: 0 },
    );
    return booking.id;
  }

  if (plan.op === "insert") {
    await insertBookingTransaction(user, booking.id, {
      kind: "deposit",
      amount: plan.amount,
      method,
    });
    await finishDepositEdit(user, booking, wasPaid, { deposit: 0 }, { deposit: plan.amount, paymentMethod: method });
    return booking.id;
  }

  const tx = (booking.transactions || []).find((row) => row.id === plan.txId);
  if (!tx) throw new Error("Không tìm thấy khoản đặt cọc");
  const currentMethod = parsePaymentMethod(tx.method);
  if (plan.op === "update" && plan.amount === tx.amount && method === currentMethod) return booking.id;
  if (plan.op === "delete") {
    await db.delete(t.bookingTransactions).where(eq(t.bookingTransactions.id, tx.id));
  } else {
    await db.update(t.bookingTransactions).set({ amount: plan.amount, method }).where(eq(t.bookingTransactions.id, tx.id));
  }
  await finishDepositEdit(
    user,
    booking,
    wasPaid,
    { deposit: tx.amount, paymentMethod: currentMethod },
    plan.amount ? { deposit: plan.amount, paymentMethod: method } : { deposit: 0 },
  );
  return booking.id;
}

async function finishDepositEdit(
  user: SessionUser,
  booking: NonNullable<Awaited<ReturnType<typeof getBooking>>>,
  wasPaid: boolean,
  before: { deposit: number; paymentMethod?: string },
  after: { deposit: number; paymentMethod?: string },
  title = "Sửa cọc",
) {
  await syncBookingMoney(booking.id);
  await audit(user.id, "booking", booking.id, "update", before, after);
  const methodNote =
    before.paymentMethod && after.paymentMethod && before.paymentMethod !== after.paymentMethod
      ? ` · ${PAYMENT_METHOD_LABEL[parsePaymentMethod(before.paymentMethod)]} → ${PAYMENT_METHOD_LABEL[parsePaymentMethod(after.paymentMethod)]}`
      : "";
  await notifyBookingChange({
    actor: user,
    bookingId: booking.id,
    title: `${title} · ${booking.guestName}`,
    body: `${user.fullName} · ${formatVnd(before.deposit)} → ${formatVnd(after.deposit)}${methodNote}`,
  });
  await dispatchCheckinPaidZalo(user.id, booking.id, wasPaid).catch((error) => console.error("zalo booking", error));
}

export async function settleOtaDebt(
  user: SessionUser,
  bookingId: string,
  data: { paidAt?: string; note?: string; photo?: string } = {},
) {
  const booking = await getBooking(bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  if (!canSettleOtaDebt(booking)) throw new Error("Chỉ ghi nhận OTA sau khi mọi phòng đã checkout và còn công nợ");
  const amount = bookingOtaSplit(booking).otaDue;
  if (amount <= 0) throw new Error("Công nợ OTA đã tất toán");
  const tx = await insertBookingTransaction(user, booking.id, {
    kind: "ota",
    amount,
    method: "company",
    paidAt: data.paidAt,
    note: data.note || "Đã nhận tiền OTA",
    photo: data.photo,
  });
  await audit(user.id, "booking_tx", tx.id, "create", null, { bookingId: booking.id, kind: "ota", amount, method: "company" });
  await syncBookingMoney(booking.id);
  return booking.id;
}

export async function recordBookingRefund(
  user: SessionUser,
  bookingId: string,
  data: { amount?: number; paymentMethod?: string; reason?: string; paidAt?: string; note?: string; photo?: string },
) {
  if (!can(user.role, "cancelBooking")) throw new Error("Chỉ quản lý mới hoàn tiền");
  const booking = await getBooking(bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  const stayed = booking.rooms.some((row) => row.status === "departed" || row.status === "inhouse");
  if (!stayed) throw new Error("Chỉ hoàn tiền khi khách đã nhận hoặc đã trả phòng");
  const collected = salePaid(booking).deposit;
  const already = refundTotal(booking);
  const refundable = stayRefundable(collected, already);
  if (refundable <= 0) throw new Error("Không còn tiền để hoàn");
  const amount = Math.max(0, Math.round(data.amount || 0));
  if (amount <= 0) throw new Error("Nhập số tiền hoàn");
  if (amount > refundable) throw new Error(`Không hoàn quá số đã thu còn lại ${formatVnd(refundable)}`);
  const method = parsePaymentMethod(data.paymentMethod);
  const reason = parseStayRefundReason(data.reason);
  const tx = await insertBookingTransaction(user, booking.id, {
    kind: "refund",
    amount,
    method,
    paidAt: data.paidAt,
    note: data.note || STAY_REFUND_REASON_LABEL[reason],
    photo: data.photo,
  });
  const db = await getDb();
  const now = nowISO();
  const next = addRefundSplit(booking, refundSplitFromMethod(amount, method));
  const patch = {
    refundReason: reason,
    refundedAt: todayVN(),
    updatedAt: now,
    updatedBy: user.id,
  };
  for (const row of booking.rooms) {
    await db.update(t.roomSales).set(patch).where(eq(t.roomSales.id, row.id));
    await audit(user.id, "room_sale", row.id, "refund", {
      refundCash: row.refundCash,
      refundTransfer: row.refundTransfer,
      refundCompany: row.refundCompany,
      refundedAt: row.refundedAt,
      refundReason: row.refundReason,
    }, { ...next, ...patch, txId: tx.id });
  }
  await syncBookingMoney(booking.id);
  await notifyBookingChange({
    actor: user,
    bookingId: booking.id,
    title: `Hoàn tiền · ${booking.guestName}`,
    body: `${user.fullName} · ${formatVnd(amount)} từ ${PAYMENT_METHOD_LABEL[method]} · ${STAY_REFUND_REASON_LABEL[reason]}`,
  });
  return booking.id;
}

function assertCanCancel(user: SessionUser) {
  if (!can(user.role, "cancelBooking")) throw new Error("Chỉ quản lý mới hủy booking");
}

async function releaseStayAfterSaleClose(actorId: string, sale: { roomId: string; pmsCode: string | null; status: string }) {
  const code = sale.pmsCode?.trim();
  if (!code) return;
  const db = await getDb();
  await db
    .update(t.stays)
    .set({ status: saleStatusToStay(sale.status), updatedAt: nowISO(), updatedBy: actorId })
    .where(
      and(
        eq(t.stays.roomId, sale.roomId),
        eq(t.stays.pmsCode, code),
        inArray(t.stays.status, ["arriving", "inhouse", "departing"]),
      ),
    );
}

async function saveCancelSourceEmail(bookingId: string, email?: { sourceEmail?: string; sourceEmailImage?: string }) {
  const sourceEmail = email?.sourceEmail?.trim() || "";
  const sourceEmailImage = email?.sourceEmailImage?.trim() || "";
  if (!sourceEmail && !sourceEmailImage) return;
  const db = await getDb();
  await db
    .update(t.roomSales)
    .set({
      cancelSourceEmail: sourceEmail || null,
      cancelSourceEmailImage: sourceEmailImage || null,
      updatedAt: nowISO(),
    })
    .where(or(eq(t.roomSales.bookingId, bookingId), eq(t.roomSales.id, bookingId)));
}

export async function cancelBooking(
  user: SessionUser,
  bookingId: string,
  asNoShow = false,
  opts?: { refundDeposit?: boolean; sourceEmail?: string; sourceEmailImage?: string },
) {
  assertCanCancel(user);
  const booking = await getBooking(bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  const active = booking.rooms.filter((row) => isActiveSaleStatus(row.status));
  if (!active.length) throw new Error("Booking đã đóng");
  if (asNoShow && active.some((row) => row.status !== "reserved")) {
    throw new Error("No-show chỉ khi mọi phòng còn giữ chỗ");
  }
  await saveCancelSourceEmail(booking.id, opts);
  const refundDeposit = Boolean(opts?.refundDeposit) && !isOtaSource(booking.source);
  if (refundDeposit) {
    const hold = collectedSplit(salePaid(booking).deposit, booking.checkinPaid).hold;
    if (hold > 0) {
      await insertBookingTransaction(user, booking.id, {
        kind: "refund",
        amount: hold,
        method: depositMethodOf(booking, booking.checkinPaid, booking.checkinMethod),
      });
    }
  }
  for (const row of active) {
    await cancelRoomSale(user, row.id, asNoShow, { silent: true, refundDeposit, skipMoneySync: true });
  }
  await syncBookingMoney(booking.id);
  await notifyBookingChange({
    actor: user,
    bookingId: booking.id,
    title: `${asNoShow ? "No-show" : "Hủy booking"} · ${booking.guestName}`,
    body: `${user.fullName} · ${active.length} phòng · ${booking.roomLabel}`,
  });
  await dispatchBookingZalo(user.id, "booking_cancelled", booking.id).catch((error) => console.error("zalo booking", error));
  return booking.id;
}

export async function checkinRoomSale(user: SessionUser, id: string) {
  const db = await getDb();
  const before = (await db.select().from(t.roomSales).where(eq(t.roomSales.id, id)).limit(1))[0];
  if (!before) throw new Error("Không tìm thấy chỗ bán");
  if (before.status !== "reserved") throw new Error("Chỉ nhận phòng khi đang giữ chỗ");
  const today = todayVN();
  if (today < before.checkIn) throw new Error("Chưa đến ngày nhận phòng");
  const bookingId = before.bookingId || before.id;
  const prior = await getBooking(bookingId);
  const wasPaidInhouse = prior ? bookingCheckinPaidReady(prior) : false;
  const now = nowISO();
  const patch = { status: "inhouse" as const, checkedInAt: now, updatedAt: now, updatedBy: user.id };
  await db.update(t.roomSales).set(patch).where(eq(t.roomSales.id, id));
  await applySaleRoomState(user.id, { roomId: before.roomId, status: "inhouse" });
  await audit(user.id, "room_sale", id, "checkin", before, { status: "inhouse", checkedInAt: now });
  await dispatchCheckinPaidZalo(user.id, bookingId, wasPaidInhouse).catch((error) => console.error("zalo booking", error));
}

function assertCheckoutCollected(booking: Awaited<ReturnType<typeof getBooking>>) {
  if (!booking) throw new Error("Không tìm thấy booking");
  const otaDebt = isOtaDebt(booking.source, booking.otaPaymentMode);
  const due = otaDebt ? bookingOtaSplit(booking).guestDue : guestCheckoutDue(booking.due, booking.source, booking.otaPaymentMode);
  if (due > 0) {
    throw new Error(otaDebt ? `Chưa thu phụ thu. Còn ${formatVnd(due)}` : `Chưa thu đủ. Còn phải thu ${formatVnd(due)}`);
  }
}

export async function checkoutRoomSale(user: SessionUser, id: string, opts?: { skipMoneySync?: boolean }) {
  const db = await getDb();
  const before = (await db.select().from(t.roomSales).where(eq(t.roomSales.id, id)).limit(1))[0];
  if (!before) throw new Error("Không tìm thấy chỗ bán");
  if (before.status !== "inhouse") throw new Error("Chỉ trả phòng khi khách đang ở");
  await assertCheckoutCollected(await getBooking(before.bookingId || before.id));
  const now = nowISO();
  await db
    .update(t.roomSales)
    .set({ status: "departed", checkedOutAt: now, updatedAt: now, updatedBy: user.id })
    .where(eq(t.roomSales.id, id));
  await applySaleRoomState(user.id, { roomId: before.roomId, status: "departed" });
  await audit(user.id, "room_sale", id, "checkout", before, { status: "departed", checkedOutAt: now });
  if (!opts?.skipMoneySync) await syncBookingMoney(before.bookingId || before.id);
}

export async function reopenRoomSale(user: SessionUser, id: string) {
  if (user.role !== "manager") throw new Error("Chỉ quản lý mới mở lại phòng đã trả");
  const db = await getDb();
  const before = (await db.select().from(t.roomSales).where(eq(t.roomSales.id, id)).limit(1))[0];
  if (!before) throw new Error("Không tìm thấy chỗ bán");
  if (before.status !== "departed") throw new Error("Chỉ mở lại phòng đã trả");
  const room = (await db.select().from(t.rooms).where(eq(t.rooms.id, before.roomId)).limit(1))[0];
  if (!room) throw new Error("Không tìm thấy phòng");
  if (room.opsStatus === "ooo") throw new Error(`P.${room.number} đang OOO, không thể mở lại`);
  const occupied = (
    await db
      .select({ id: t.roomSales.id })
      .from(t.roomSales)
      .where(and(eq(t.roomSales.roomId, before.roomId), eq(t.roomSales.status, "inhouse")))
      .limit(1)
  )[0];
  if (occupied) throw new Error("Phòng đang có booking khác ở");
  const now = nowISO();
  const patch = { status: "inhouse" as const, checkedOutAt: null, updatedAt: now, updatedBy: user.id };
  await db.update(t.roomSales).set(patch).where(eq(t.roomSales.id, id));
  await applySaleRoomState(user.id, { roomId: before.roomId, status: "inhouse" });
  await audit(user.id, "room_sale", id, "status", before, patch);
}

export async function checkinBooking(user: SessionUser, bookingId: string) {
  const booking = await getBooking(bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  const ready = booking.rooms.filter((row) => row.status === "reserved" && todayVN() >= row.checkIn);
  if (!ready.length) throw new Error("Chưa đến ngày nhận, hoặc không còn phòng giữ chỗ");
  for (const row of ready) await checkinRoomSale(user, row.id);
  return booking.id;
}

export async function checkoutBooking(user: SessionUser, bookingId: string) {
  const booking = await getBooking(bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  const staying = booking.rooms.filter((row) => row.status === "inhouse");
  if (!staying.length) throw new Error("Không có phòng đang ở");
  assertCheckoutCollected(booking);
  for (const row of staying) await checkoutRoomSale(user, row.id, { skipMoneySync: true });
  await syncBookingMoney(booking.id);
  return booking.id;
}

export async function cancelRoomSale(user: SessionUser, id: string, asNoShow = false, opts?: { silent?: boolean; refundDeposit?: boolean; skipMoneySync?: boolean }) {
  assertCanCancel(user);
  const db = await getDb();
  const before = (await db.select().from(t.roomSales).where(eq(t.roomSales.id, id)).limit(1))[0];
  if (!before) throw new Error("Không tìm thấy chỗ bán");
  if (!isActiveSaleStatus(before.status)) throw new Error("Chỗ đã đóng");
  if (asNoShow && before.status !== "reserved") throw new Error("No-show chỉ áp dụng chỗ đang giữ");
  const status: SaleStatus = asNoShow ? "no_show" : "cancelled";
  const refundDeposit = !asNoShow && !isOtaSource(before.source) && Boolean(opts?.refundDeposit);
  const keepRevenueOnCancel = !asNoShow && isOtaSource(before.source) && otaCancelKeepsRevenue(before.checkIn, todayVN());
  const refund = refundDeposit
    ? { ...depositRefundSplit(before), refundedAt: todayVN() }
    : {};
  if (refundDeposit && !opts?.skipMoneySync) {
    const hold = collectedSplit(salePaid(before).deposit, before.checkinPaid).hold;
    if (hold > 0) {
      await insertBookingTransaction(user, before.bookingId || before.id, {
        kind: "refund",
        amount: hold,
        method: depositMethodOf(before, before.checkinPaid, before.checkinMethod),
      });
    }
  }
  await db
    .update(t.roomSales)
    .set({ status, keepRevenueOnCancel, ...refund, updatedAt: nowISO(), updatedBy: user.id })
    .where(eq(t.roomSales.id, id));
  await releaseStayAfterSaleClose(user.id, { roomId: before.roomId, pmsCode: before.pmsCode, status });
  await audit(user.id, "room_sale", id, asNoShow ? "no_show" : "cancel", before, { status, ...refund });
  if (!opts?.skipMoneySync) await syncBookingMoney(before.bookingId || before.id);
  if (opts?.silent) return;
  const bookingId = before.bookingId || before.id;
  await notifyBookingChange({
    actor: user,
    bookingId,
    title: `${asNoShow ? "No-show" : "Hủy phòng"} · ${before.guestName}`,
    body: `${user.fullName}`,
  });
  await dispatchBookingZalo(user.id, "booking_cancelled", bookingId).catch((error) => console.error("zalo booking", error));
}
