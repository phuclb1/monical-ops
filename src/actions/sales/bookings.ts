"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as repo from "@/lib/repos";
import { can } from "@/lib/permissions";
import { collectedSplit, isActiveSaleStatus, isOtaSource, parseCommissionKind, parseCommissionValue, parseDiscountKind, parseDiscountValue, parseMoney, parsePaymentMethod, parseStayRefundReason, salePaid } from "@/lib/sales";
import { assertActionPace } from "@/lib/rate-limit";
import { actionBack, assertDepositRefund, fail, refresh, requireCancel, requireRefund, requireSales, saleFromForm } from "./shared";

export async function createSaleAction(formData: FormData) {
  const user = await requireSales();
  const date = String(formData.get("date") || "");
  const roomIds = formData.getAll("roomId").map(String).filter(Boolean);
  const back = `/sales/new?date=${encodeURIComponent(date)}&room=${encodeURIComponent(roomIds[0] || "")}`;
  let created: { id: string; bookingId: string };
  try {
    assertActionPace(user.id, "create-sale");
    created = await repo.createRoomSale(user, saleFromForm(formData));
  } catch (e) {
    if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e;
    fail(back, e);
  }
  refresh();
  redirect(`/sales/bookings/${created.bookingId}`);
}

export async function addRoomsToBookingAction(formData: FormData) {
  const user = await requireSales();
  const id = String(formData.get("id"));
  const roomIds = formData.getAll("roomId").map(String).filter(Boolean);
  let result: { mode: "applied" | "requested"; bookingId: string };
  try {
    assertActionPace(user.id, "add-rooms", id);
    result = await repo.submitAddRooms(user, id, roomIds);
  } catch (e) {
    fail(`/sales/${id}`, e);
  }
  refresh();
  revalidatePath(`/sales/${id}`);
  revalidatePath(`/sales/bookings/${result.bookingId}`);
  redirect(`/sales/bookings/${result.bookingId}${result.mode === "requested" ? "?approval=requested" : ""}`);
}

export async function updateSaleAction(formData: FormData) {
  const user = await requireSales();
  const id = String(formData.get("id"));
  try {
    assertActionPace(user.id, "update-sale", id);
    if (user.role !== "manager") {
      throw new Error("Lễ tân sửa ngày và tiền tại trang booking để gửi quản lý duyệt");
    }
    await repo.updateRoomSale(user, id, saleFromForm(formData));
  } catch (e) {
    fail(`/sales/${id}`, e);
  }
  refresh();
  revalidatePath(`/sales/${id}`);
}

export async function checkinBookingRoomAction(formData: FormData) {
  const user = await requireSales();
  const bookingId = String(formData.get("bookingId") || "");
  const id = String(formData.get("id") || "");
  const back = `/sales/bookings/${bookingId}`;
  try {
    assertActionPace(user.id, "checkin", id);
    const sale = await repo.getRoomSale(id);
    if (!sale || sale.bookingKey !== bookingId) throw new Error("Phòng không thuộc booking này");
    await repo.checkinRoomSale(user, id);
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  revalidatePath(`/sales/${id}`);
  redirect(back);
}

export async function checkoutBookingRoomAction(formData: FormData) {
  const user = await requireSales();
  const bookingId = String(formData.get("bookingId") || "");
  const id = String(formData.get("id") || "");
  const back = `/sales/bookings/${bookingId}`;
  try {
    assertActionPace(user.id, "checkout", id);
    const sale = await repo.getRoomSale(id);
    if (!sale || sale.bookingKey !== bookingId) throw new Error("Phòng không thuộc booking này");
    await repo.checkoutRoomSale(user, id);
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  revalidatePath(`/sales/${id}`);
  redirect(back);
}

export async function reopenBookingRoomAction(formData: FormData) {
  const user = await requireSales();
  const bookingId = String(formData.get("bookingId") || "");
  const id = String(formData.get("id") || "");
  const back = `/sales/bookings/${bookingId}`;
  try {
    assertActionPace(user.id, "reopen", id);
    const sale = await repo.getRoomSale(id);
    if (!sale || sale.bookingKey !== bookingId) throw new Error("Phòng không thuộc booking này");
    await repo.reopenRoomSale(user, id);
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  revalidatePath(`/sales/${id}`);
  redirect(back);
}

export async function checkinBookingAction(formData: FormData) {
  const user = await requireSales();
  const bookingId = String(formData.get("bookingId") || "");
  const back = `/sales/bookings/${bookingId}`;
  try {
    assertActionPace(user.id, "checkin-booking", bookingId);
    await repo.checkinBooking(user, bookingId);
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  redirect(back);
}

export async function checkoutBookingAction(formData: FormData) {
  const user = await requireSales();
  const bookingId = String(formData.get("bookingId") || "");
  const back = `/sales/bookings/${bookingId}`;
  try {
    assertActionPace(user.id, "checkout-booking", bookingId);
    await repo.checkoutBooking(user, bookingId);
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  redirect(back);
}

export async function checkinSaleAction(formData: FormData) {
  const user = await requireSales();
  const id = String(formData.get("id"));
  const back = actionBack(formData, `/sales/${id}`);
  try {
    assertActionPace(user.id, "checkin", id);
    await repo.checkinRoomSale(user, id);
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(`/sales/${id}`);
  if (back !== `/sales/${id}`) redirect(back);
}

export async function checkoutSaleAction(formData: FormData) {
  const user = await requireSales();
  const id = String(formData.get("id"));
  const back = actionBack(formData, `/sales/${id}`);
  try {
    assertActionPace(user.id, "checkout", id);
    await repo.checkoutRoomSale(user, id);
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(`/sales/${id}`);
  if (back !== `/sales/${id}`) redirect(back);
}

export async function cancelSaleAction(formData: FormData) {
  const user = await requireCancel();
  const id = String(formData.get("id"));
  const back = actionBack(formData, `/sales/${id}`);
  const asNoShow = String(formData.get("asNoShow") || "") === "1";
  try {
    assertActionPace(user.id, "cancel-sale", id);
    const sale = await repo.getRoomSale(id);
    const otherActive = Boolean(sale?.peers.some((row) => isActiveSaleStatus(row.status)));
    const hold = !sale || otherActive ? 0 : collectedSplit(salePaid(sale).deposit, sale.checkinPaid).hold;
    const refundDeposit = !asNoShow && !isOtaSource(sale?.source) && assertDepositRefund(hold, sale?.checkIn || "", formData);
    await repo.cancelRoomSale(user, id, asNoShow, { refundDeposit });
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(`/sales/${id}`);
  if (back !== `/sales/${id}`) redirect(back);
}

export async function recordBookingPaymentAction(formData: FormData) {
  const user = await requireSales();
  const bookingId = String(formData.get("bookingId") || "");
  const back = `/sales/bookings/${bookingId}`;
  try {
    assertActionPace(user.id, "payment", bookingId);
    await repo.recordBookingPayment(user, bookingId, {
      amount: parseMoney(formData.get("amount")),
      settle: String(formData.get("settle") || "") === "1",
      paymentMethod: parsePaymentMethod(formData.get("paymentMethod")),
      paidAt: String(formData.get("paidAt") || ""),
      note: String(formData.get("note") || ""),
      photo: String(formData.get("photo") || ""),
    });
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  redirect(back);
}

export async function updateBookingDepositAction(formData: FormData) {
  const user = await requireSales();
  const bookingId = String(formData.get("bookingId") || "");
  const back = `/sales/bookings/${bookingId}`;
  const txId = String(formData.get("txId") || "").trim();
  try {
    assertActionPace(user.id, "edit-deposit", bookingId);
    await repo.updateBookingDeposit(user, bookingId, {
      txId: txId || undefined,
      amount: parseMoney(formData.get("amount")),
      paymentMethod: parsePaymentMethod(formData.get("paymentMethod")),
    });
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  redirect(back);
}

export async function settleOtaDebtAction(formData: FormData) {
  const user = await requireSales();
  const bookingId = String(formData.get("bookingId") || "");
  const back = actionBack(formData, `/sales/bookings/${bookingId}`);
  try {
    assertActionPace(user.id, "ota-settle", bookingId);
    await repo.settleOtaDebt(user, bookingId, {
      paidAt: String(formData.get("paidAt") || ""),
      note: String(formData.get("note") || ""),
      photo: String(formData.get("photo") || ""),
    });
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  revalidatePath("/reports/ota");
  redirect(back);
}

export async function recordBookingRefundAction(formData: FormData) {
  const user = await requireRefund();
  const bookingId = String(formData.get("bookingId") || "");
  const back = actionBack(formData, `/sales/bookings/${bookingId}`);
  if (String(formData.get("refunded") || "") !== "1") {
    fail(back, new Error("Xác nhận đã hoàn tiền trước khi ghi"));
  }
  try {
    assertActionPace(user.id, "refund", bookingId);
    await repo.recordBookingRefund(user, bookingId, {
      amount: parseMoney(formData.get("amount")),
      paymentMethod: parsePaymentMethod(formData.get("paymentMethod")),
      reason: parseStayRefundReason(formData.get("reason")),
      paidAt: String(formData.get("paidAt") || ""),
      note: String(formData.get("note") || ""),
      photo: String(formData.get("photo") || ""),
    });
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  revalidatePath(`/sales/bookings/${bookingId}`);
  redirect(back);
}

export async function updateBookingAction(formData: FormData) {
  const user = await requireSales();
  const bookingId = String(formData.get("bookingId") || "");
  const back = `/sales/bookings/${bookingId}`;
  const editPrice = can(user.role, "editBookingPrice");
  const assignments = formData.getAll("saleId").map((saleId) => ({
    saleId: String(saleId),
    roomId: String(formData.get(`room-${saleId}`) || ""),
    checkIn: String(formData.get(`checkIn-${saleId}`) || ""),
    checkOut: String(formData.get(`checkOut-${saleId}`) || ""),
    breakfast: formData.getAll(`breakfast-${saleId}`).map(String).includes("1"),
    adults: formData.get(`adults-${saleId}`) == null ? undefined : Number(formData.get(`adults-${saleId}`)),
    children: formData.get(`children-${saleId}`) == null ? undefined : Number(formData.get(`children-${saleId}`)),
    discountKind: parseDiscountKind(formData.get(`discountKind-${saleId}`)),
    discountValue: parseDiscountValue(formData.get(`discountKind-${saleId}`), formData.get(`discountValue-${saleId}`)),
    rate: editPrice && formData.has(`rate-${saleId}`) ? parseMoney(formData.get(`rate-${saleId}`)) : undefined,
  }));
  let result: { mode: "applied" | "requested"; bookingId: string };
  try {
    assertActionPace(user.id, "update-booking", bookingId);
    result = await repo.submitBookingUpdate(user, bookingId, {
      assignments,
      guestName: String(formData.get("guestName") || ""),
      guestPhone: String(formData.get("guestPhone") || ""),
      source: String(formData.get("source") || ""),
      otaPaymentMode: String(formData.get("otaPaymentMode") || "") === "hotel" ? "hotel" : "debt",
      otaCommissionKind: parseCommissionKind(formData.get("otaCommissionKind")),
      otaCommissionValue: parseCommissionValue(formData.get("otaCommissionKind"), formData.get("otaCommissionValue")),
      invoiceRequested: String(formData.get("invoiceRequested") || "") === "1",
      breakfastAdults: Number(formData.get("breakfastAdults") || 0),
      breakfastChildren: Number(formData.get("breakfastChildren") || 0),
      cars: Math.max(0, Number(formData.get("cars") || 0) || 0),
      bikes: Math.max(0, Number(formData.get("bikes") || 0) || 0),
      notes: String(formData.get("notes") || ""),
      removedSaleIds: formData.getAll("removeSaleId").map(String).filter(Boolean),
      otaTotal: editPrice && formData.has("otaTotal") ? parseMoney(formData.get("otaTotal")) : undefined,
    });
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  redirect(`${back}${result.mode === "requested" ? "?approval=requested" : ""}`);
}

export async function moveGanttSaleAction(formData: FormData) {
  const user = await requireSales();
  const back = actionBack(formData, "/sales");
  try {
    assertActionPace(user.id, "gantt-move", String(formData.get("saleId") || ""));
    const result = await repo.submitGanttMove(user, {
      saleId: String(formData.get("saleId") || ""),
      roomId: String(formData.get("roomId") || ""),
      checkIn: String(formData.get("checkIn") || ""),
      checkOut: String(formData.get("checkOut") || ""),
    });
    if (result.mode === "requested") {
      refresh();
      redirect(`/sales/bookings/${result.bookingId}?approval=requested`);
    }
  } catch (e) {
    if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e;
    fail(back, e);
  }
  refresh();
  redirect(back);
}

export async function cancelBookingAction(formData: FormData) {
  const user = await requireCancel();
  const bookingId = String(formData.get("bookingId") || "");
  const back = `/sales/bookings/${bookingId}`;
  const asNoShow = String(formData.get("asNoShow") || "") === "1";
  try {
    assertActionPace(user.id, "cancel-booking", bookingId);
    const booking = await repo.getBooking(bookingId);
    const active = booking?.rooms.filter((row) => isActiveSaleStatus(row.status)) || [];
    const checkIn = active.reduce((min, row) => (row.checkIn < min ? row.checkIn : min), active[0]?.checkIn || booking?.checkIn || "");
    const hold = booking ? collectedSplit(salePaid(booking).deposit, booking.checkinPaid).hold : 0;
    const refundDeposit = !asNoShow && !isOtaSource(booking?.source) && assertDepositRefund(hold, checkIn, formData);
    await repo.cancelBooking(user, bookingId, asNoShow, { refundDeposit });
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  redirect(back);
}

export async function approveBookingChangeAction(formData: FormData) {
  const user = await requireSales();
  const bookingId = String(formData.get("bookingId") || "");
  const back = `/sales/bookings/${bookingId}`;
  try {
    assertActionPace(user.id, "approve", String(formData.get("requestId") || ""));
    await repo.approveBookingChange(user, String(formData.get("requestId") || ""));
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  redirect(`${back}?approval=approved`);
}

export async function rejectBookingChangeAction(formData: FormData) {
  const user = await requireSales();
  const bookingId = String(formData.get("bookingId") || "");
  const back = `/sales/bookings/${bookingId}`;
  try {
    assertActionPace(user.id, "reject", String(formData.get("requestId") || ""));
    await repo.rejectBookingChange(
      user,
      String(formData.get("requestId") || ""),
      String(formData.get("reviewNote") || ""),
    );
  } catch (e) {
    fail(back, e);
  }
  refresh();
  revalidatePath(back);
  redirect(`${back}?approval=rejected`);
}
