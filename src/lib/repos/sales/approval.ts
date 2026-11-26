import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import * as t from "@/db/schema";
import { nid, nowISO } from "../../datetime";
import { can, canReviewBookingRequest } from "../../permissions";
import { bookingPayMethods, collectedSplit, parsePaymentMethod } from "../../sales";
import type { Role, SessionUser } from "../../types";
import { notifyBookingChange } from "./notify";
import { approvalChanges } from "../../booking-approval-diff";
import { audit } from "../audit";
import { listRooms } from "../rooms";
import { getUser, listUsers } from "../users";
import { type BookingUpdateInput, updateBooking } from "./booking";
import { addRoomsToBooking } from "./create";
import { type SaleExtraDraft, addBookingExtra, removeBookingExtra } from "./extras";
import { moveGanttSale } from "./move";
import { getBooking } from "./queries";

type ApprovalKind = "booking_update" | "move_room" | "add_rooms" | "add_extra" | "remove_extra";
type RequestPayload =
  | { kind: "booking_update"; data: BookingUpdateInput }
  | { kind: "move_room"; data: { saleId: string; roomId: string; checkIn: string; checkOut: string } }
  | { kind: "add_rooms"; saleId: string; roomIds: string[] }
  | { kind: "add_extra"; data: SaleExtraDraft }
  | { kind: "remove_extra"; extraId: string };

type BookingView = NonNullable<Awaited<ReturnType<typeof getBooking>>>;

function snapshotBooking(booking: BookingView) {
  return {
    guestName: booking.guestName,
    guestPhone: booking.guestPhone,
    source: booking.source,
    otaPaymentMode: booking.otaPaymentMode,
    otaCommissionKind: booking.otaCommissionKind === "amount" ? "amount" : "percent",
    otaCommissionValue: booking.otaCommissionValue || 0,
    invoiceRequested: booking.invoiceRequested,
    adults: booking.adults,
    children: booking.children,
    breakfastAdults: booking.breakfastAdults,
    breakfastChildren: booking.breakfastChildren,
    cars: booking.cars,
    bikes: booking.bikes,
    deposit: booking.deposit,
    cashPaid: booking.cashPaid,
    transferPaid: booking.transferPaid,
    companyPaid: booking.companyPaid,
    notes: booking.notes,
    rooms: booking.rooms
      .map((row) => ({
        id: row.id,
        roomId: row.roomId,
        status: row.status,
        checkIn: row.checkIn,
        checkOut: row.checkOut,
        rate: row.rate,
        breakfast: row.breakfast,
        discountKind: row.discountKind,
        discountValue: row.discountValue,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    extras: booking.extras
      .map((row) => ({
        id: row.id,
        typeId: row.typeId,
        kind: row.kind,
        name: row.name,
        qty: row.qty,
        unitPrice: row.unitPrice,
        unit: row.unit,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    checkinPaid: booking.checkinPaid || 0,
    checkinMethod: booking.checkinMethod || "",
  };
}

function same(a: unknown, b: unknown) {
  return JSON.stringify(withCheckin(a)) === JSON.stringify(withCheckin(b));
}

function withCheckin(value: unknown) {
  const record = value && typeof value === "object" ? { ...(value as Record<string, unknown>) } : {};
  const checkinPaid = Number(record.checkinPaid) || 0;
  const checkinMethod = typeof record.checkinMethod === "string" ? record.checkinMethod : "";
  delete record.checkinPaid;
  delete record.checkinMethod;
  return { ...record, checkinPaid, checkinMethod };
}

function payMethodChange(booking: Parameters<typeof bookingPayMethods>[0] & { deposit: number; checkinPaid?: number | null }, data: BookingUpdateInput) {
  const current = bookingPayMethods(booking);
  const paid = collectedSplit(booking.deposit, booking.checkinPaid);
  const hold = data.deposit !== undefined ? data.deposit : paid.hold;
  const checkin = data.checkinPaid !== undefined ? data.checkinPaid : paid.checkin;
  return {
    deposit: Boolean(data.paymentMethod && hold > 0 && parsePaymentMethod(data.paymentMethod) !== current.deposit),
    checkin: Boolean(data.checkinPaymentMethod && checkin > 0 && parsePaymentMethod(data.checkinPaymentMethod) !== current.checkin),
  };
}

type ApprovalBooking = Pick<
  BookingView,
  "source" | "otaPaymentMode" | "otaCommissionKind" | "otaCommissionValue" | "deposit" | "checkinPaid" | "checkinMethod" | "cashPaid" | "transferPaid" | "companyPaid" | "rooms" | "roomTotal"
>;

export function bookingChangeFlags(booking: ApprovalBooking, data: BookingUpdateInput) {
  let room = false;
  let price = false;
  let other = false;
  if (data.source !== undefined && data.source !== booking.source) other = true;
  if (data.otaPaymentMode !== undefined && data.otaPaymentMode !== booking.otaPaymentMode) other = true;
  if (data.otaCommissionKind !== undefined && data.otaCommissionKind !== (booking.otaCommissionKind === "amount" ? "amount" : "percent")) price = true;
  if (data.otaCommissionValue !== undefined && data.otaCommissionValue !== (booking.otaCommissionValue || 0)) price = true;
  if (data.otaTotal !== undefined && Math.round(data.otaTotal) !== Math.round(booking.roomTotal || 0)) price = true;
  const paid = collectedSplit(booking.deposit, booking.checkinPaid);
  if (data.deposit !== undefined && data.deposit !== paid.hold) other = true;
  if (data.checkinPaid !== undefined && data.checkinPaid !== paid.checkin) other = true;
  const methods = payMethodChange(booking, data);
  if (methods.deposit || methods.checkin) other = true;
  if (data.cashPaid !== undefined && data.cashPaid !== booking.cashPaid) other = true;
  if (data.transferPaid !== undefined && data.transferPaid !== booking.transferPaid) other = true;
  if (data.companyPaid !== undefined && data.companyPaid !== booking.companyPaid) other = true;
  const roomById = new Map(booking.rooms.map((row) => [row.id, row]));
  if ((data.removedSaleIds || []).some((id) => roomById.has(id))) other = true;
  for (const assignment of data.assignments) {
    const current = roomById.get(assignment.saleId);
    if (!current) {
      other = true;
      continue;
    }
    if (assignment.roomId !== current.roomId) room = true;
    if (assignment.checkIn !== undefined && assignment.checkIn !== current.checkIn) other = true;
    if (assignment.checkOut !== undefined && assignment.checkOut !== current.checkOut) other = true;
    if (assignment.breakfast !== undefined && assignment.breakfast !== current.breakfast) other = true;
    if (assignment.discountKind !== undefined && assignment.discountKind !== current.discountKind) other = true;
    if (assignment.discountValue !== undefined && assignment.discountValue !== current.discountValue) other = true;
    if (assignment.rate !== undefined && Math.round(assignment.rate) !== Math.round(current.rate || 0)) price = true;
  }
  return { room, price, other };
}

export function bookingChangeRequiresApproval(booking: ApprovalBooking, data: BookingUpdateInput) {
  const flags = bookingChangeFlags(booking, data);
  return flags.room || flags.price || flags.other;
}

export function bookingUpdateNeedsRequest(role: Role, booking: ApprovalBooking, data: BookingUpdateInput) {
  if (role === "manager") return false;
  const flags = bookingChangeFlags(booking, data);
  if (flags.other) return true;
  if (flags.room && !can(role, "reassignBookingRoom")) return true;
  if (flags.price && !can(role, "editBookingPrice")) return true;
  return false;
}

function updateSummary(booking: BookingView, data: BookingUpdateInput) {
  const labels = new Set<string>();
  const removed = (data.removedSaleIds || []).filter((id) => booking.rooms.some((row) => row.id === id));
  if (removed.length === 1) labels.add("xóa 1 phòng");
  if (removed.length > 1) labels.add(`xóa ${removed.length} phòng`);
  const roomById = new Map(booking.rooms.map((row) => [row.id, row]));
  for (const assignment of data.assignments) {
    const current = roomById.get(assignment.saleId);
    if (!current) continue;
    if (assignment.roomId !== current.roomId) labels.add("đổi phòng");
    if (assignment.checkIn !== current.checkIn || assignment.checkOut !== current.checkOut) labels.add("đổi ngày ở");
    if (assignment.breakfast !== current.breakfast) labels.add("sửa ăn sáng");
    if (
      assignment.discountKind !== current.discountKind ||
      assignment.discountValue !== current.discountValue
    ) {
      labels.add("sửa chiết khấu");
    }
  }
  const paid = collectedSplit(booking.deposit, booking.checkinPaid);
  if (data.deposit !== undefined && data.deposit !== paid.hold) labels.add("điều chỉnh tiền đã thu");
  if (data.checkinPaid !== undefined && data.checkinPaid !== paid.checkin) labels.add("sửa thu check-in");
  const methods = payMethodChange(booking, data);
  if (methods.deposit) labels.add("đổi hình thức đặt cọc");
  if (methods.checkin) labels.add("đổi hình thức thu check-in");
  if (data.source !== undefined && data.source !== booking.source) labels.add("đổi nguồn booking");
  if (data.otaPaymentMode !== undefined && data.otaPaymentMode !== booking.otaPaymentMode) labels.add("đổi công nợ OTA");
  if (
    (data.otaCommissionKind !== undefined && data.otaCommissionKind !== (booking.otaCommissionKind === "amount" ? "amount" : "percent")) ||
    (data.otaCommissionValue !== undefined && data.otaCommissionValue !== (booking.otaCommissionValue || 0))
  ) labels.add("sửa hoa hồng OTA");
  return labels.size ? [...labels].join(" · ") : "sửa thông tin booking";
}

async function createRequest(
  user: SessionUser,
  booking: BookingView,
  kind: ApprovalKind,
  summary: string,
  payload: RequestPayload,
) {
  const db = await getDb();
  const pending = (
    await db
      .select({ id: t.bookingChangeRequests.id })
      .from(t.bookingChangeRequests)
      .where(
        and(
          eq(t.bookingChangeRequests.bookingId, booking.id),
          eq(t.bookingChangeRequests.status, "pending"),
        ),
      )
      .limit(1)
  )[0];
  if (pending) throw new Error("Booking đang có một đề nghị chờ quản lý duyệt");
  const id = nid();
  const requestedAt = nowISO();
  await db.insert(t.bookingChangeRequests).values({
    id,
    bookingId: booking.id,
    kind,
    status: "pending",
    summary,
    beforeJson: JSON.stringify(snapshotBooking(booking)),
    payloadJson: JSON.stringify(payload),
    proposedJson: JSON.stringify({ summary }),
    requestedBy: user.id,
    requestedAt,
  });
  await audit(user.id, "booking", booking.id, "request", undefined, { requestId: id, summary });
  await notifyBookingChange({
    actor: user,
    bookingId: booking.id,
    title: `Cần duyệt sửa booking · ${booking.guestName}`,
    body: `${user.fullName} · ${summary}`,
  });
  return { mode: "requested" as const, bookingId: booking.id, requestId: id };
}

export async function submitBookingUpdate(user: SessionUser, bookingId: string, data: BookingUpdateInput) {
  const booking = await getBooking(bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  if (!bookingUpdateNeedsRequest(user.role, booking, data)) {
    await updateBooking(user, bookingId, data);
    return { mode: "applied" as const, bookingId: booking.id };
  }
  return createRequest(user, booking, "booking_update", updateSummary(booking, data), {
    kind: "booking_update",
    data,
  });
}

export async function submitGanttMove(
  user: SessionUser,
  data: { saleId: string; roomId: string; checkIn: string; checkOut: string },
) {
  const booking = await getBooking(data.saleId);
  if (!booking) throw new Error("Không tìm thấy booking");
  const sale = booking.rooms.find((row) => row.id === data.saleId);
  if (!sale) throw new Error("Không tìm thấy chỗ bán");
  const datesChanged = data.checkIn !== sale.checkIn || data.checkOut !== sale.checkOut;
  const roomChanged = data.roomId !== sale.roomId;
  const roomOnly = !datesChanged && (!roomChanged || can(user.role, "reassignBookingRoom"));
  if (user.role === "manager" || roomOnly) {
    const bookingId = await moveGanttSale(user, data);
    return { mode: "applied" as const, bookingId };
  }
  return createRequest(user, booking, "move_room", datesChanged ? "đổi ngày ở trên sơ đồ" : "đổi phòng trên sơ đồ", {
    kind: "move_room",
    data,
  });
}

export async function submitAddRooms(user: SessionUser, saleId: string, roomIds: string[]) {
  if (user.role === "manager") {
    const created = await addRoomsToBooking(user, saleId, roomIds);
    return { mode: "applied" as const, bookingId: created.bookingId };
  }
  const booking = await getBooking(saleId);
  if (!booking) throw new Error("Không tìm thấy booking");
  return createRequest(user, booking, "add_rooms", `thêm ${roomIds.length} phòng`, {
    kind: "add_rooms",
    saleId,
    roomIds,
  });
}

export async function submitAddExtra(
  user: SessionUser,
  bookingId: string,
  data: SaleExtraDraft,
) {
  if (user.role === "manager") {
    const id = await addBookingExtra(user, bookingId, data);
    return { mode: "applied" as const, bookingId: id };
  }
  const booking = await getBooking(bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  return createRequest(user, booking, "add_extra", `thêm phụ thu ${data.name?.trim() || "theo danh mục"}`, {
    kind: "add_extra",
    data,
  });
}

export async function submitRemoveExtra(
  user: SessionUser,
  bookingId: string,
  extraId: string,
) {
  if (user.role === "manager") {
    const id = await removeBookingExtra(user, extraId);
    return { mode: "applied" as const, bookingId: id };
  }
  const booking = await getBooking(bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  const extra = booking.extras.find((row) => row.id === extraId);
  if (!extra) throw new Error("Không tìm thấy dịch vụ");
  return createRequest(user, booking, "remove_extra", `xóa phụ thu ${extra.name}`, {
    kind: "remove_extra",
    extraId,
  });
}

function parsePayload(raw: string) {
  return JSON.parse(raw) as RequestPayload;
}

async function markConflict(
  user: SessionUser,
  request: typeof t.bookingChangeRequests.$inferSelect,
  message: string,
) {
  const db = await getDb();
  const reviewedAt = nowISO();
  await db
    .update(t.bookingChangeRequests)
    .set({ status: "conflicted", reviewedBy: user.id, reviewedAt, reviewNote: message })
    .where(eq(t.bookingChangeRequests.id, request.id));
  await audit(user.id, "booking", request.bookingId, "conflict", undefined, {
    requestId: request.id,
    summary: request.summary,
    reason: message,
  });
}

async function assertCanReviewRequest(user: SessionUser, requestedBy: string) {
  if (!can(user.role, "approveBookingChange")) throw new Error("Không có quyền duyệt sửa booking");
  const requester = await getUser(requestedBy);
  if (!canReviewBookingRequest(user.role, requester?.role || "")) {
    throw new Error("Trưởng lễ tân chỉ duyệt đề nghị của lễ tân");
  }
}

export async function approveBookingChange(user: SessionUser, requestId: string) {
  if (!can(user.role, "approveBookingChange")) throw new Error("Không có quyền duyệt sửa booking");
  const db = await getDb();
  const request = (
    await db
      .select()
      .from(t.bookingChangeRequests)
      .where(eq(t.bookingChangeRequests.id, requestId))
      .limit(1)
  )[0];
  if (!request) throw new Error("Không tìm thấy đề nghị");
  if (request.status !== "pending") throw new Error("Đề nghị này đã được xử lý");
  await assertCanReviewRequest(user, request.requestedBy);
  const booking = await getBooking(request.bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  if (!same(snapshotBooking(booking), JSON.parse(request.beforeJson))) {
    const message = "Booking đã thay đổi sau khi gửi đề nghị; cần tạo đề nghị mới";
    await markConflict(user, request, message);
    throw new Error(message);
  }
  try {
    const payload = parsePayload(request.payloadJson);
    if (payload.kind === "booking_update") await updateBooking(user, request.bookingId, payload.data);
    if (payload.kind === "move_room") await moveGanttSale(user, payload.data);
    if (payload.kind === "add_rooms") await addRoomsToBooking(user, payload.saleId, payload.roomIds);
    if (payload.kind === "add_extra") await addBookingExtra(user, request.bookingId, payload.data);
    if (payload.kind === "remove_extra") await removeBookingExtra(user, payload.extraId);
  } catch (error) {
    const message = (error as Error).message || "Không thể áp dụng đề nghị";
    await markConflict(user, request, message);
    throw error;
  }
  const reviewedAt = nowISO();
  await db
    .update(t.bookingChangeRequests)
    .set({
      status: "approved",
      reviewedBy: user.id,
      reviewedAt,
      appliedAt: reviewedAt,
    })
    .where(eq(t.bookingChangeRequests.id, request.id));
  await audit(user.id, "booking", request.bookingId, "approve", undefined, {
    requestId: request.id,
    summary: request.summary,
  });
  await notifyBookingChange({
    actor: user,
    bookingId: request.bookingId,
    title: "Đề nghị sửa booking đã được duyệt",
    body: `${user.fullName} · ${request.summary}`,
  });
  return request.bookingId;
}

export async function rejectBookingChange(user: SessionUser, requestId: string, note: string) {
  if (!can(user.role, "approveBookingChange")) throw new Error("Không có quyền duyệt sửa booking");
  const reason = note.trim();
  if (!reason) throw new Error("Nhập lý do từ chối");
  const db = await getDb();
  const request = (
    await db
      .select()
      .from(t.bookingChangeRequests)
      .where(eq(t.bookingChangeRequests.id, requestId))
      .limit(1)
  )[0];
  if (!request) throw new Error("Không tìm thấy đề nghị");
  if (request.status !== "pending") throw new Error("Đề nghị này đã được xử lý");
  await assertCanReviewRequest(user, request.requestedBy);
  const reviewedAt = nowISO();
  await db
    .update(t.bookingChangeRequests)
    .set({
      status: "rejected",
      reviewedBy: user.id,
      reviewedAt,
      reviewNote: reason,
    })
    .where(eq(t.bookingChangeRequests.id, request.id));
  await audit(user.id, "booking", request.bookingId, "reject", undefined, {
    requestId: request.id,
    summary: request.summary,
    reason,
  });
  await notifyBookingChange({
    actor: user,
    bookingId: request.bookingId,
    title: "Đề nghị sửa booking bị từ chối",
    body: `${user.fullName} · ${reason}`,
  });
  return request.bookingId;
}

export async function listBookingChangeRequests(bookingId: string) {
  const booking = await getBooking(bookingId);
  const key = booking?.id || bookingId;
  const db = await getDb();
  const [rows, users, rooms] = await Promise.all([
    db
      .select()
      .from(t.bookingChangeRequests)
      .where(eq(t.bookingChangeRequests.bookingId, key))
      .orderBy(desc(t.bookingChangeRequests.requestedAt)),
    listUsers(),
    listRooms(),
  ]);
  const names = new Map(users.map((person) => [person.id, person.fullName]));
  const roomNumbers = new Map(rooms.map((room) => [room.id, room.number]));
  return rows.map((row) => ({
    ...row,
    requestedByName: names.get(row.requestedBy) || row.requestedBy,
    requestedByRole: users.find((person) => person.id === row.requestedBy)?.role || "",
    reviewedByName: row.reviewedBy ? names.get(row.reviewedBy) || row.reviewedBy : null,
    changes: approvalChanges(row.beforeJson, row.payloadJson, roomNumbers),
  }));
}

export async function listPendingBookingChanges() {
  const db = await getDb();
  return db
    .select({
      id: t.bookingChangeRequests.id,
      bookingId: t.bookingChangeRequests.bookingId,
      summary: t.bookingChangeRequests.summary,
      requestedAt: t.bookingChangeRequests.requestedAt,
    })
    .from(t.bookingChangeRequests)
    .where(eq(t.bookingChangeRequests.status, "pending"))
    .orderBy(desc(t.bookingChangeRequests.requestedAt));
}
