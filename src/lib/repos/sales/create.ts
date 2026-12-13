import { eq, or } from "drizzle-orm";
import { nextOpsBookingCode } from "@/db/ops-codes";
import { getDb } from "@/db";
import * as t from "@/db/schema";
import { nid, nowISO, todayVN } from "../../datetime";
import { bookingQuote, catalogRate, clampBreakfastPax, collectedSplit, isActiveSaleStatus, isOtaDebt, isOtaSource, isSaleSource, nightsBetween, normalizeCommission, parsePaymentMethod, ratesFromBookingTotal, roomStayPax } from "../../sales";
import { defaultAdultsForRoomType } from "../../rooms-catalog";
import type { SaleStatus, SessionUser } from "../../types";
import { audit } from "../audit";
import { listRooms, listRoomTypes } from "../rooms";
import { assertSaleWindow, paymentOf, saleLineWindow, type SaleInput, uniqueSaleRoomIds } from "./helpers";
import { notifyBookingChange } from "./notify";
import { extraAmount } from "../../extras";
import { insertSaleExtras, resolveSaleExtras } from "./extras";
import { syncBookingMoney } from "./money-sync";
import { insertBookingTransaction } from "./transactions";
import { applySaleRoomState } from "./stay";
import { dispatchBookingWebhook } from "@/lib/booking-webhook";
import { dispatchBookingZalo, dispatchCheckinPaidZalo } from "@/lib/zalo-notify";

export async function createRoomSale(user: SessionUser, data: SaleInput) {
  const guestName = data.guestName.trim();
  if (!guestName) throw new Error("Nhập tên khách");
  if (!isSaleSource(data.source)) throw new Error("Chọn nền tảng booking");
  const origin = data.origin === "ezcloud" ? "ezcloud" : "ops";
  if (origin === "ezcloud" && !data.pmsCode?.trim()) throw new Error("Tích ezCloud thì nhập mã PMS");
  const roomIds = uniqueSaleRoomIds(data);
  const lines = roomIds.map((roomId) => ({ roomId, ...saleLineWindow(data, roomId) }));
  const rooms = [];
  for (const line of lines) {
    rooms.push({ room: await assertSaleWindow(line.roomId, line.checkIn, line.checkOut), ...line });
  }
  const today = todayVN();
  const requestedBookingId = data.bookingId?.trim() || "";
  const bookingId = requestedBookingId || nid();
  const now = nowISO();
  const db = await getDb();
  const existing = requestedBookingId
    ? (
        await db
          .select({ createdBy: t.roomSales.createdBy })
          .from(t.roomSales)
          .where(or(eq(t.roomSales.id, requestedBookingId), eq(t.roomSales.bookingId, requestedBookingId)))
          .limit(1)
      )[0]
    : undefined;
  const pmsCode =
    data.pmsCode?.trim() || (origin === "ops" ? await nextOpsBookingCode(db, now) : "");
  if (!pmsCode) throw new Error("Tích ezCloud thì nhập mã PMS");
  const paid =
    !requestedBookingId && isOtaSource(data.source)
      ? { cashPaid: 0, transferPaid: 0, companyPaid: 0, deposit: 0 }
      : paymentOf(data);
  const types = await listRoomTypes();
  const typeAdults = new Map(types.map((type) => [type.name, type.adults]));
  const roomPax = rooms.map((row) => {
    const cap = defaultAdultsForRoomType(row.room.type, typeAdults.get(row.room.type));
    return roomStayPax(cap, data.adultsByRoom?.[row.room.id], data.childrenByRoom?.[row.room.id]);
  });
  const stayAdults = roomPax.reduce((sum, row) => sum + row.adults, 0);
  const stayChildren = roomPax.reduce((sum, row) => sum + row.children, 0);
  const hasBreakfast = rooms.some((row) => row.breakfast !== false);
  const breakfastPax = clampBreakfastPax(stayAdults, stayChildren, data.breakfastAdults, data.breakfastChildren, hasBreakfast);
  if (!requestedBookingId && isOtaSource(data.source)) {
    if (data.otaTotal == null) throw new Error("Nhập tổng bill");
    const allocated = ratesFromBookingTotal(
      data.otaTotal,
      rooms.map((row) => nightsBetween(row.checkIn, row.checkOut)),
    );
    rooms.forEach((row, index) => {
      row.rate = allocated[index] || 0;
      row.discountKind = "none";
      row.discountValue = 0;
    });
  }
  const otaBill = !requestedBookingId && isOtaSource(data.source) && data.otaTotal != null
    ? Math.max(0, Math.round(data.otaTotal))
    : null;
  const quote = bookingQuote(
    rooms.map((row) => ({
      rate: row.rate,
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      breakfast: row.breakfast,
      discountKind: row.discountKind,
      discountValue: row.discountValue,
    })),
  );
  const preparedExtras = requestedBookingId ? [] : await resolveSaleExtras(data.extras || []);
  const bookingTotal = (otaBill != null ? otaBill : quote.total) + preparedExtras.reduce((sum, row) => sum + extraAmount(row, quote.nights), 0);
  const ids: string[] = [];
  for (const [index, row] of rooms.entries()) {
    const pax = roomPax[index];
    const id = nid();
    const status: SaleStatus = Boolean(data.checkinNow) && row.checkIn <= today ? "inhouse" : "reserved";
    const record = {
      id,
      bookingId,
      roomId: row.room.id,
      guestName,
      guestPhone: data.guestPhone?.trim() || null,
      origin,
      source: data.source,
      otaPaymentMode: data.otaPaymentMode === "hotel" ? "hotel" : "debt",
      ...normalizeCommission(isOtaSource(data.source), data.otaCommissionKind, data.otaCommissionValue),
      invoiceRequested: isOtaSource(data.source) || Boolean(data.invoiceRequested),
      status,
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      checkedInAt: status === "inhouse" ? now : null,
      checkedOutAt: null,
      adults: pax.adults,
      children: pax.children,
      breakfastAdults: breakfastPax.adults,
      breakfastChildren: breakfastPax.children,
      cars: Math.max(0, data.cars || 0),
      bikes: Math.max(0, data.bikes || 0),
      rate: row.rate,
      otaBill,
      discountKind: row.discountKind,
      discountValue: row.discountValue,
      deposit: paid.deposit,
      checkinPaid: Math.max(0, Math.round(data.checkinPaid || 0)),
      bookingTotal,
      refundTotal: 0,
      checkinMethod: Math.max(0, Math.round(data.checkinPaid || 0)) ? data.checkinMethod || parsePaymentMethod(data.paymentMethod) : "",
      cashPaid: paid.cashPaid,
      transferPaid: paid.transferPaid,
      companyPaid: paid.companyPaid,
      breakfast: row.breakfast,
      pmsCode,
      notes: data.notes?.trim() || null,
      sourceEmail: data.sourceEmail?.trim() || null,
      sourceEmailImage: data.sourceEmailImage?.trim() || null,
      createdAt: now,
      updatedAt: now,
      createdBy: user.id,
      updatedBy: user.id,
    };
    await db.insert(t.roomSales).values(record);
    if (status === "inhouse") await applySaleRoomState(user.id, record);
    await audit(user.id, "room_sale", id, "create", null, record);
    ids.push(id);
  }
  await insertSaleExtras(user, bookingId, preparedExtras);
  if (!requestedBookingId && !isOtaDebt(data.source, data.otaPaymentMode === "hotel" ? "hotel" : "debt")) {
    const split = collectedSplit(paid.deposit, data.checkinPaid);
    const method = parsePaymentMethod(data.paymentMethod);
    if (split.hold > 0) {
      await insertBookingTransaction(user, bookingId, {
        kind: "deposit",
        amount: split.hold,
        method,
        paidAt: now,
        photo: data.depositPhoto,
      });
    }
    if (split.checkin > 0) {
      await insertBookingTransaction(user, bookingId, {
        kind: "checkin",
        amount: split.checkin,
        method: data.checkinMethod || method,
        paidAt: now,
        photo: data.checkinPhoto,
      });
    }
  }
  await syncBookingMoney(bookingId);
  const roomLabel = rooms.length === 1 ? `P.${rooms[0].room.number}` : `${rooms.length} phòng`;
  const spanIn = rooms.reduce((min, row) => (row.checkIn < min ? row.checkIn : min), rooms[0].checkIn);
  const spanOut = rooms.reduce((max, row) => (row.checkOut > max ? row.checkOut : max), rooms[0].checkOut);
  await notifyBookingChange({
    actor: user,
    bookingId,
    title: `${existing ? "Thêm phòng" : "Đặt phòng"} · ${guestName}`,
    body: `${user.fullName} · ${roomLabel} · ${spanIn} → ${spanOut} · ${bookingTotal.toLocaleString("vi-VN")}₫`,
  });
  if (!requestedBookingId) {
    await dispatchBookingZalo(user.id, "booking_created", bookingId).catch((error) => console.error("zalo booking", error));
    if (data.checkinNow) {
      await dispatchCheckinPaidZalo(user.id, bookingId, false).catch((error) => console.error("zalo booking", error));
    }
  }
  await dispatchBookingWebhook({
    actor: user,
    bookingId,
    events: existing ? ["booking.rooms_added"] : ["booking.created"],
  }).catch((error) => console.error("booking webhook", error));
  return { id: ids[0], bookingId };
}

export async function addRoomsToBooking(user: SessionUser, saleId: string, roomIds: string[]) {
  const db = await getDb();
  const before = (await db.select().from(t.roomSales).where(eq(t.roomSales.id, saleId)).limit(1))[0];
  if (!before) throw new Error("Không tìm thấy chỗ bán");
  if (!isActiveSaleStatus(before.status)) throw new Error("Chỗ đã đóng, không thêm phòng");
  const ids = uniqueSaleRoomIds({ roomIds, guestName: before.guestName, rate: before.rate, source: before.source, checkIn: before.checkIn, checkOut: before.checkOut });
  const members = before.bookingId
    ? await db.select().from(t.roomSales).where(eq(t.roomSales.bookingId, before.bookingId))
    : [before];
  const taken = new Set(members.filter((row) => isActiveSaleStatus(row.status)).map((row) => row.roomId));
  if (ids.some((roomId) => taken.has(roomId))) throw new Error("Phòng đã thuộc booking này");
  const bookingId = before.bookingId || before.id;
  if (!before.bookingId) {
    await db.update(t.roomSales).set({ bookingId, updatedAt: nowISO(), updatedBy: user.id }).where(eq(t.roomSales.id, saleId));
  }
  const [types, rooms] = await Promise.all([listRoomTypes(), listRooms()]);
  const typeByName = Object.fromEntries(types.map((type) => [type.name, type]));
  const rates: Record<string, number> = {};
  for (const id of ids) {
    const room = rooms.find((row) => row.id === id);
    rates[id] = catalogRate(typeByName[room?.type || ""], before.checkIn);
  }
  return createRoomSale(user, {
    roomIds: ids,
    bookingId,
    guestName: before.guestName,
    guestPhone: before.guestPhone || "",
    source: before.source,
    otaPaymentMode: before.otaPaymentMode === "hotel" ? "hotel" : "debt",
    otaCommissionKind: before.otaCommissionKind === "amount" ? "amount" : "percent",
    otaCommissionValue: before.otaCommissionValue || (before.otaCommissionKind === "amount" ? 0 : before.otaCommissionPercent || 0),
    invoiceRequested: before.invoiceRequested,
    checkIn: before.checkIn,
    checkOut: before.checkOut,
    breakfastAdults: before.breakfastAdults ?? undefined,
    breakfastChildren: before.breakfastChildren ?? undefined,
    cars: before.cars,
    bikes: before.bikes,
    rate: before.rate,
    rates,
    breakfasts: Object.fromEntries(ids.map((id) => [id, before.breakfast !== false])),
    discounts: Object.fromEntries(ids.map((id) => [id, { kind: "none", value: 0 }])),
    deposit: before.deposit,
    checkinPaid: before.checkinPaid,
    checkinMethod: before.checkinMethod,
    cashPaid: before.cashPaid,
    transferPaid: before.transferPaid,
    companyPaid: before.companyPaid,
    pmsCode: before.pmsCode || "",
    notes: before.notes || "",
    origin: before.origin,
  });
}
