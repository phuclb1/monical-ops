import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import * as t from "@/db/schema";
import { parseAuditJson } from "@/lib/repos/audit";
import { auditActorName } from "@/lib/audit-view/view";
import { SALE_SOURCE_LABEL } from "@/lib/constants";
import { breakfastDay } from "@/lib/breakfast-report";
import { addDaysVN, prevDate, todayVN } from "@/lib/datetime";
import { listRooms, listRoomTypes } from "@/lib/repos/rooms";
import { listBookingLogs } from "@/lib/repos/sales/logs";
import { getBooking, listBookingsOnStayDate, listRoomSalesOverlapping } from "@/lib/repos/sales/queries";
import { getUser } from "@/lib/repos/users";
import { bookingInflowSplit, collectedSplit, commissionAmount, isOtaDebt, isOtaSource, otaMoneySplit } from "@/lib/sales";
import type { SaleSource } from "@/lib/types";
import type { SepayTransaction } from "@/lib/sepay";
import { sendZaloToGroup } from "@/lib/zalo-client";
import { claimZaloSchedule, loadZaloGroups, loadZaloMessages, zaloChannel, zaloMessagingEnabled } from "@/lib/zalo-session";
import { scheduleIsDue, zaloBookingImage, zaloCreatedEvent, type ZaloMessageEvent } from "@/lib/zalo-messages";
import {
  bookingCheckinPaidReady,
  bookingEditSummary,
  checkinPaidActorIds,
  bookingZaloVars,
  breakfastZaloVars,
  moneyInZaloVars,
  receptionDigest,
  receptionZaloVars,
  renderZaloTemplate,
  zaloBreakfastLabel,
  zaloOutbound,
  zaloRoomCategories,
  type ZaloChannelKey,
} from "@/lib/zalo-templates";

export async function sendZaloChannel(actorId: string, key: ZaloChannelKey, vars: Record<string, string | number>) {
  const channel = await zaloChannel(key);
  if (!(await zaloMessagingEnabled())) return { sent: false as const, channel, reason: "off" as const };
  if (!channel.groupId) return { sent: false as const, channel, reason: "no-group" as const };
  const message = zaloOutbound(renderZaloTemplate(channel.template, vars));
  await sendZaloToGroup(actorId, channel.groupId, message);
  return { sent: true as const, channel, message };
}

async function staffName(userId: string) {
  if (!userId) return "—";
  const person = await getUser(userId);
  return auditActorName(userId, person?.fullName);
}

function auditRecord(raw: string | null) {
  const value = parseAuditJson(raw);
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

async function checkinPaidNames(booking: { id: string; total: number; rooms: { id: string }[] }) {
  const ids = [...new Set([booking.id, ...booking.rooms.map((row) => row.id)])].filter(Boolean);
  const db = await getDb();
  const rows = ids.length
    ? await db
        .select({
          action: t.auditLogs.action,
          actorId: t.auditLogs.actorId,
          beforeJson: t.auditLogs.beforeJson,
          afterJson: t.auditLogs.afterJson,
          createdAt: t.auditLogs.createdAt,
        })
        .from(t.auditLogs)
        .where(and(eq(t.auditLogs.entity, "room_sale"), inArray(t.auditLogs.entityId, ids)))
    : [];
  const picked = checkinPaidActorIds(
    rows.map((row) => ({
      action: row.action,
      actorId: row.actorId,
      createdAt: row.createdAt,
      before: auditRecord(row.beforeJson),
      after: auditRecord(row.afterJson),
    })),
    booking.total,
  );
  const [checkinBy, paidBy] = await Promise.all([staffName(picked.checkinBy), staffName(picked.paidBy)]);
  return { checkinBy, paidBy };
}

async function pendingRequester(bookingId: string) {
  const db = await getDb();
  const row = (
    await db
      .select({ requestedBy: t.bookingChangeRequests.requestedBy })
      .from(t.bookingChangeRequests)
      .where(and(eq(t.bookingChangeRequests.bookingId, bookingId), eq(t.bookingChangeRequests.status, "pending")))
      .orderBy(desc(t.bookingChangeRequests.requestedAt))
      .limit(1)
  )[0];
  return row?.requestedBy || "";
}

async function recentEditText(bookingId: string, actorId: string) {
  const [logs, rooms] = await Promise.all([listBookingLogs(bookingId), listRooms()]);
  const edits = logs.filter((row) => row.actorId === actorId && row.action !== "create" && row.changes.length);
  if (!edits.length) return "";
  const newest = new Date(edits[0].createdAt).getTime();
  const burst = edits.filter((row) => newest - new Date(row.createdAt).getTime() < 15_000);
  const seen = new Set<string>();
  const changes = [];
  for (const row of burst) {
    for (const change of row.changes) {
      const stamp = `${change.key}|${change.before}|${change.after}`;
      if (seen.has(stamp)) continue;
      seen.add(stamp);
      changes.push(change);
    }
  }
  const numbers = Object.fromEntries(rooms.map((room) => [room.id, room.number]));
  return bookingEditSummary(changes, numbers);
}

export async function dispatchBookingZalo(actorId: string, event: ZaloMessageEvent, bookingId: string) {
  if (!(await zaloMessagingEnabled())) return;
  const booking = await getBooking(bookingId);
  if (!booking) return;
  const first = [...booking.rooms].sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  const creatorId = first?.createdBy || actorId;
  const requesterId = event === "booking_updated" ? await pendingRequester(bookingId) : "";
  const editorId = event === "booking_updated" ? requesterId || actorId : "";
  const approverId = event === "booking_updated" && requesterId ? actorId : "";
  const handlerId = event === "booking_checkin_paid" ? actorId : "";
  const cancellerId = event === "booking_cancelled" ? actorId : "";
  const paidNames = event === "booking_checkin_paid" ? await checkinPaidNames(booking) : null;
  const [createdBy, editedBy, approvedBy, handledBy, cancelledBy, edits] = await Promise.all([
    staffName(creatorId),
    staffName(editorId),
    staffName(approverId),
    staffName(handlerId),
    staffName(cancellerId),
    event === "booking_updated" ? recentEditText(bookingId, actorId) : Promise.resolve(""),
  ]);
  const source = SALE_SOURCE_LABEL[booking.source as SaleSource] || booking.source;
  const ota = isOtaSource(booking.source);
  const inflow = booking.transactions?.length ? bookingInflowSplit(booking.transactions) : null;
  const split = otaMoneySplit({
    source: booking.source,
    otaPaymentMode: booking.otaPaymentMode,
    roomTotal: booking.roomTotal,
    extrasTotal: booking.extrasTotal,
    deposit: booking.deposit,
    refunded: booking.refundTotal,
    guestCollected: inflow?.guestCollected,
    otaCollected: inflow?.otaCollected,
    otaCommissionKind: booking.otaCommissionKind,
    otaCommissionValue: booking.otaCommissionValue,
    otaCommissionPercent: booking.otaCommissionPercent,
  });
  const deposit = collectedSplit(booking.deposit, booking.checkinPaid).hold;
  const dueAtCheckin = isOtaDebt(booking.source, booking.otaPaymentMode) ? 0 : booking.due;
  const commission = ota
    ? commissionAmount(booking.roomTotal, booking.otaCommissionKind, booking.otaCommissionValue || booking.otaCommissionPercent)
    : 0;
  const vars = bookingZaloVars({
    code: booking.pmsCode || booking.id,
    source,
    guest: booking.guestName,
    rooms: booking.roomLabel,
    hang: zaloRoomCategories(booking.rooms),
    invoice: Boolean(booking.invoiceRequested),
    roomSubtotal: booking.subtotal,
    discount: booking.discount,
    afterDiscount: booking.roomTotal,
    deposit,
    dueAtCheckin,
    ota,
    extras: booking.extrasTotal,
    commission,
    debt: split.otaDue,
    breakfast: zaloBreakfastLabel(booking.rooms),
    createdBy,
    editedBy,
    approvedBy: approverId ? approvedBy : "Không cần duyệt",
    handledBy,
    checkedInBy: paidNames?.checkinBy,
    collectedBy: paidNames?.paidBy,
    cancelledBy,
    collected: booking.deposit,
    edited: edits,
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    due: booking.due,
  });
  const image = zaloBookingImage(event === "booking_created" ? zaloCreatedEvent(ota) : event, booking);
  const wanted = event === "booking_created" ? zaloCreatedEvent(ota) : event;
  const [messages, groups] = await Promise.all([loadZaloMessages(), loadZaloGroups()]);
  for (const message of messages) {
    if (!message.enabled || message.kind !== "trigger" || message.event !== wanted) continue;
    const group = groups.find((item) => item.slot === message.group);
    if (!group?.groupId) continue;
    await sendZaloToGroup(actorId, group.groupId, renderZaloTemplate(message.template, vars), image).catch((error) => {
      console.error("zalo booking", error);
    });
  }
}

export async function dispatchMoneyInZalo(tx: SepayTransaction) {
  if (!(await zaloMessagingEnabled())) return { sent: false as const, reason: "off" as const };
  const [messages, groups] = await Promise.all([loadZaloMessages(), loadZaloGroups()]);
  const targets = messages.filter((message) => message.enabled && message.kind === "trigger" && message.event === "money_in");
  if (!targets.length) return { sent: false as const, reason: "disabled" as const };
  const vars = moneyInZaloVars({
    gateway: tx.gateway,
    accountNumber: tx.accountNumber,
    subAccount: tx.subAccount,
    amount: tx.transferAmount,
    content: tx.content,
    description: tx.description,
    at: tx.transactionDate,
    balance: tx.accumulated,
    reference: tx.referenceCode,
    code: tx.code,
  });
  let sent = 0;
  for (const message of targets) {
    const group = groups.find((item) => item.slot === message.group);
    if (!group?.groupId) continue;
    await sendZaloToGroup("sepay-webhook", group.groupId, renderZaloTemplate(message.template, vars));
    sent += 1;
  }
  if (!sent) return { sent: false as const, reason: "no-group" as const };
  return { sent: true as const, count: sent };
}

export async function dispatchCheckinPaidZalo(actorId: string, bookingId: string, wasReady: boolean) {
  if (wasReady) return;
  const booking = await getBooking(bookingId);
  if (!booking || !bookingCheckinPaidReady(booking)) return;
  await dispatchBookingZalo(actorId, "booking_checkin_paid", bookingId);
}

export async function receptionNoticeVars(date = todayVN()) {
  const bookings = await listBookingsOnStayDate(date);
  return receptionZaloVars(receptionDigest(bookings, date), date);
}

export async function breakfastNoticeVars(date = todayVN()) {
  const [sales, types] = await Promise.all([
    listRoomSalesOverlapping(prevDate(date), date, ["reserved", "inhouse", "departed"]),
    listRoomTypes(),
  ]);
  return breakfastZaloVars(breakfastDay(sales, date, types));
}

async function scheduleVars(messageId: string, date: string) {
  if (messageId === "daily-breakfast") return breakfastNoticeVars(date);
  if (messageId === "daily-reception") return receptionNoticeVars(date);
  return { noiDung: messageId };
}

export async function sendReceptionZalo(actorId: string, date = todayVN()) {
  return sendZaloChannel(actorId, "reception", await receptionNoticeVars(date));
}

export async function runDueZaloSchedules(now = new Date()) {
  if (!(await zaloMessagingEnabled())) return [];
  const [messages, groups] = await Promise.all([loadZaloMessages(), loadZaloGroups()]);
  const sent: string[] = [];
  for (const message of messages) {
    if (!scheduleIsDue(message, now)) continue;
    const group = groups.find((item) => item.slot === message.group);
    if (!group?.groupId) continue;
    const claimed = await claimZaloSchedule(message.id, todayVN(now));
    if (!claimed) continue;
    const vars = await scheduleVars(message.id, todayVN(now));
    await sendZaloToGroup("zalo-cron", group.groupId, renderZaloTemplate(message.template, vars));
    sent.push(message.id);
  }
  return sent;
}

export async function sendMessagePreview(actorId: string, messageId: string) {
  const [messages, groups] = await Promise.all([loadZaloMessages(), loadZaloGroups()]);
  const message = messages.find((item) => item.id === messageId);
  if (!message) throw new Error("Không có tin này.");
  const group = groups.find((item) => item.slot === message.group);
  if (!group?.groupId) throw new Error("Chọn nhóm nhận cho tin này trước khi gửi thử.");
  const today = todayVN();
  const vars =
    message.event === "money_in"
      ? moneyInZaloVars({
          gateway: "Vietcombank",
          accountNumber: "1017588888",
          subAccount: "",
          amount: 10_000,
          content: "NGUYEN VAN A chuyen tien",
          description: "NGUYEN VAN A chuyen tien",
          at: `${today} 11:08:33`,
          balance: 1_500_000,
          reference: "FT24012345678",
          code: "",
        })
      : message.kind === "schedule"
        ? await scheduleVars(message.id, today)
        : message.id === "booking-created-ota"
          ? bookingZaloVars({
              code: "TEST",
              source: "Agoda",
              guest: "YIXIN CAI - Agoda - 1810865021",
              rooms: "P.305",
              hang: "Deluxe",
              invoice: false,
              roomSubtotal: 1_148_000,
              discount: 0,
              afterDiscount: 1_148_000,
              deposit: 0,
              dueAtCheckin: 0,
              ota: true,
              extras: 0,
              commission: 172_200,
              debt: 975_800,
              breakfast: "Có",
              createdBy: "Monical Agent",
              editedBy: "Monical Agent",
              approvedBy: "Không cần duyệt",
              edited: "",
              checkIn: "2026-12-18",
              checkOut: "2026-12-19",
              due: 1_148_000,
            })
          : bookingZaloVars({
              code: "TEST",
              source: "Zalo",
              guest: "Khách thử",
              rooms: "P.101",
              hang: "Deluxe",
              invoice: true,
              roomSubtotal: 2_000_000,
              discount: 200_000,
              afterDiscount: 1_800_000,
              deposit: 500_000,
              dueAtCheckin: 1_300_000,
              breakfast: "Có",
              createdBy: "Minh Quản lý",
              editedBy: "Ngân Lễ tân",
              approvedBy: "Minh Quản lý",
              handledBy: "Ngân Lễ tân",
              checkedInBy: "Ngân Lễ tân",
              collectedBy: "Minh Quản lý",
              cancelledBy: "Minh Quản lý",
              collected: 1_800_000,
              edited: "Ngày nhận phòng: 29/09/2026 → 30/09/2026",
              checkIn: today,
              checkOut: addDaysVN(today, 1),
              due: 1500000,
            });
  await sendZaloToGroup(actorId, group.groupId, renderZaloTemplate(message.template, vars));
  return { groupId: group.groupId, name: message.name };
}

export async function sendChannelPreview(actorId: string, key: ZaloChannelKey) {
  if (key === "booking") {
    const today = todayVN();
    return sendZaloChannel(
      actorId,
      "booking",
      bookingZaloVars({
        code: "TEST",
        source: "Zalo",
        guest: "Khách thử",
        rooms: "P.101",
        hang: "Deluxe",
        invoice: true,
        roomSubtotal: 2_000_000,
        discount: 200_000,
        afterDiscount: 1_800_000,
        deposit: 500_000,
        dueAtCheckin: 1_300_000,
        breakfast: "Có",
        createdBy: "Minh Quản lý",
        editedBy: "Ngân Lễ tân",
        approvedBy: "Minh Quản lý",
        handledBy: "Ngân Lễ tân",
        checkedInBy: "Ngân Lễ tân",
        collectedBy: "Minh Quản lý",
        collected: 1_800_000,
        edited: "",
        checkIn: today,
        checkOut: addDaysVN(today, 1),
        due: 1500000,
      }),
    );
  }
  if (key === "reception") return sendReceptionZalo(actorId);
  return sendZaloChannel(actorId, "task", { noiDung: "Đây là tin thử từ trang việc." });
}
