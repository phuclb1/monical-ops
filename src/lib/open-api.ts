import { SALE_SOURCE_LABEL } from "@/lib/constants";
import { catalogRate, isActiveSaleStatus, isOpsBookingCode, isOtaSource, parseMoney, parseSaleSource, rangesOverlap, withChannelCode } from "@/lib/sales";
import { loadOpenApiToken } from "@/lib/open-api-settings";
import { listRoomBusyRanges, listRooms, listRoomTypes } from "@/lib/repos/rooms";
import { addRoomsToBooking, updateBooking } from "@/lib/repos/sales";
import { bookingsByIds, findBookingRefByPmsCode, getBooking, listOpenBookingRefs } from "@/lib/repos/sales/queries";
import type { SaleInput } from "@/lib/repos/sales/helpers";
import type { SessionUser } from "@/lib/types";

export { findBookingRefByPmsCode };

export const OPEN_API_ACTOR_ID = "open-api-agent";

export function openApiActor(): SessionUser {
  return {
    id: OPEN_API_ACTOR_ID,
    username: "open-api",
    fullName: "Monical Agent",
    role: "manager",
    departmentId: "",
    departmentCode: "management",
    sessionVersion: 0,
  };
}

export function isMachineBookingActor(actorId: string | null | undefined) {
  return actorId === OPEN_API_ACTOR_ID || actorId === "ingest-agent";
}

export function normalizeRoomNumber(value: string | null | undefined) {
  return String(value || "")
    .replace(/^p\.?/i, "")
    .trim();
}

export function envOpenApiSecret() {
  const dedicated = process.env.OPEN_API_SECRET?.trim();
  if (dedicated) return dedicated;
  const ingest = process.env.INGEST_SECRET?.trim();
  if (ingest) return ingest;
  if (process.env.NODE_ENV === "production") return "";
  return process.env.SESSION_SECRET?.trim() || "ops-monical-dev-secret-change-me";
}

export async function resolveOpenApiSecret() {
  try {
    const stored = await loadOpenApiToken();
    if (stored) return stored;
  } catch {
    // local tests / DB chưa sẵn
  }
  return envOpenApiSecret();
}

export function requestMatchesOpenApiSecret(request: Request, expected: string) {
  if (!expected) return false;
  const header = request.headers.get("authorization") || "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const alt = request.headers.get("x-open-api-secret")?.trim() || request.headers.get("x-ingest-secret")?.trim() || "";
  return secretMatches(expected, bearer || alt);
}

export async function openApiAuthorized(request: Request) {
  return requestMatchesOpenApiSecret(request, await resolveOpenApiSecret());
}

export function secretMatches(expected: string, given: string) {
  if (!expected || !given || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export type OpenBookingRoom = {
  saleId: string;
  roomId: string;
  roomNumber: string | null;
  roomType: string | null;
  status: string;
  checkIn: string;
  checkOut: string;
  rate: number;
  adults: number;
  children: number;
  breakfast: boolean;
};

export type OpenBooking = {
  id: string;
  pmsCode: string | null;
  guestName: string;
  guestPhone: string | null;
  origin: string;
  source: string;
  status: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  adults: number;
  children: number;
  notes: string | null;
  sourceEmail: string | null;
  sourceEmailImage: string | null;
  total: number;
  otaCommissionKind: "percent" | "amount";
  otaCommissionValue: number;
  deposit: number;
  rooms: OpenBookingRoom[];
  createdAt: string;
  updatedAt: string;
};

type BookingView = NonNullable<Awaited<ReturnType<typeof getBooking>>>;

export function parseOpenSince(raw: string | null | undefined) {
  const value = String(raw || "").trim();
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T00:00:00.000Z`;
  if (/^\d{10,13}$/.test(value)) {
    const ms = value.length <= 10 ? Number(value) * 1000 : Number(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
}

export function openBookingTouchedAt(booking: {
  createdAt: string;
  rooms?: { updatedAt?: string | null }[];
}) {
  return (booking.rooms || []).reduce((max, row) => {
    const at = row.updatedAt || "";
    return at && at > max ? at : max;
  }, booking.createdAt || "");
}

export function openBookingChangedSince(
  booking: { createdAt: string; rooms?: { updatedAt?: string | null }[] },
  since: string,
) {
  const cursor = parseOpenSince(since);
  if (!cursor) return true;
  return openBookingTouchedAt(booking) > cursor;
}

export function serializeOpenBooking(booking: BookingView): OpenBooking {
  const updatedAt = openBookingTouchedAt(booking);
  return {
    id: booking.id,
    pmsCode: booking.pmsCode,
    guestName: booking.guestName,
    guestPhone: booking.guestPhone,
    origin: booking.origin,
    source: booking.source,
    status: booking.status,
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
    nights: booking.nights,
    adults: booking.adults,
    children: booking.children,
    notes: booking.notes,
    sourceEmail: booking.sourceEmail || null,
    sourceEmailImage: booking.sourceEmailImage || null,
    total: booking.roomTotal || booking.total,
    otaCommissionKind: booking.otaCommissionKind === "amount" ? "amount" : "percent",
    otaCommissionValue: booking.otaCommissionValue || 0,
    deposit: booking.deposit,
    rooms: booking.rooms.map((row) => ({
      saleId: row.id,
      roomId: row.roomId,
      roomNumber: row.room?.number || null,
      roomType: row.room?.type || null,
      status: row.status,
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      rate: row.rate,
      adults: row.adults,
      children: row.children,
      breakfast: row.breakfast !== false,
    })),
    createdAt: booking.createdAt,
    updatedAt,
  };
}

export async function getOpenBooking(ref: string) {
  const value = ref.trim();
  if (!value) return null;
  const byId = await getBooking(value);
  if (byId) return serializeOpenBooking(byId);
  const key = await findBookingRefByPmsCode(value);
  if (!key) return null;
  const booking = await getBooking(key);
  return booking ? serializeOpenBooking(booking) : null;
}

export async function listOpenBookings(input: {
  from?: string;
  to?: string;
  status?: string;
  origin?: string;
  since?: string;
  limit?: number;
}) {
  const limit = Math.min(200, Math.max(1, Math.round(input.limit || 50)));
  const statusFilter = (input.status || "active")
    .split(",")
    .map((row) => row.trim().toLowerCase())
    .filter(Boolean);
  const all = statusFilter.includes("all");
  const activeOnly = statusFilter.includes("active") || (!all && !statusFilter.length);
  const origin = input.origin?.trim().toLowerCase() || "";
  const since = parseOpenSince(input.since);
  const ids = await listOpenBookingRefs({
    from: input.from,
    to: input.to,
    statuses: all ? undefined : activeOnly ? ["reserved", "inhouse"] : statusFilter,
    origin,
    since,
    limit: Math.min(400, limit * 4),
  });
  const rows = (await bookingsByIds(ids)).filter((booking) => {
    if (origin && booking.origin !== origin) return false;
    if (since && !openBookingChangedSince(booking, since)) return false;
    if (input.from && booking.checkOut <= input.from) return false;
    if (input.to && booking.checkIn >= input.to) return false;
    if (all) return true;
    if (activeOnly) return booking.status === "reserved" || booking.status === "inhouse";
    return statusFilter.includes(booking.status);
  });
  const listed = since
    ? [...rows].sort((a, b) => openBookingTouchedAt(b).localeCompare(openBookingTouchedAt(a)))
    : rows;
  return listed.slice(0, limit).map(serializeOpenBooking);
}

export type OpenBookingRoomDraft = {
  roomNumber?: string;
  roomId?: string;
  rate?: number;
  checkIn?: string;
  checkOut?: string;
  adults?: number;
  children?: number;
  breakfast?: boolean;
};

export type OpenBookingCreateDraft = {
  guestName: string;
  guestPhone: string;
  source: string;
  origin: string;
  checkIn: string;
  checkOut: string;
  pmsCode: string;
  channelCode: string;
  notes: string;
  sourceEmail: string;
  sourceEmailImage: string;
  deposit: number;
  paymentMethod: string;
  invoiceRequested: boolean;
  checkinNow: boolean;
  rooms: OpenBookingRoomDraft[];
  otaCommissionKind?: "percent" | "amount";
  otaCommissionValue?: number;
  otaTotal?: number;
};

export function parseOpenBookingCreate(body: unknown): OpenBookingCreateDraft {
  const record = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const guestName = text(record.guestName);
  if (!guestName) throw new Error("Nhập tên khách");
  const checkIn = dateOf(record.checkIn ?? record.arrivalDate);
  const checkOut = dateOf(record.checkOut ?? record.departureDate);
  if (!checkIn || !checkOut) throw new Error("Ngày nhận / trả không hợp lệ");
  if (checkOut <= checkIn) throw new Error("Ngày trả phải sau ngày nhận");
  const origin = text(record.origin).toLowerCase() === "ezcloud" ? "ezcloud" : "ops";
  const sourceRaw = text(record.source ?? record.platform ?? record.channel);
  const source = sourceRaw ? parseSaleSource(sourceRaw) : origin === "ezcloud" ? "ezcloud" : "walk_in";
  const rooms = collectRoomDrafts(record, checkIn, checkOut);
  if (!rooms.length) throw new Error("Chọn phòng");
  const ota = isOtaSource(source);
  if (ota) {
    for (const room of rooms) room.rate = undefined;
  }
  const commission = parseCommission(record);
  const otaTotal = ota ? readBill(record) : undefined;
  const draft = foldChannelReference({
    guestName,
    guestPhone: text(record.guestPhone),
    source,
    origin,
    checkIn,
    checkOut,
    pmsCode: text(record.pmsCode),
    channelCode: "",
    notes: text(record.notes),
    sourceEmail: text(record.sourceEmail).slice(0, 120_000),
    sourceEmailImage: text(record.sourceEmailImage).slice(0, 900_000),
    deposit: moneyOf(record.deposit),
    paymentMethod: text(record.paymentMethod) || "cash",
    invoiceRequested: Boolean(record.invoiceRequested),
    checkinNow: Boolean(record.checkinNow),
    rooms,
    ...commission,
    ...(otaTotal != null ? { otaTotal } : {}),
  });
  if (isOtaSource(draft.source) && draft.otaTotal == null) throw new Error("Nhập tổng bill");
  return draft;
}

export function agentBookingName(guestName: string, source: string, channelCode: string) {
  const code = channelCode.trim();
  const platform = source in SALE_SOURCE_LABEL ? SALE_SOURCE_LABEL[source as keyof typeof SALE_SOURCE_LABEL] : source.trim();
  let name = guestName.trim();
  const tail = ` - ${platform} - ${code}`;
  if (!code || !platform) return name;
  if (name.endsWith(tail)) return name;
  const marker = ` - ${code}`;
  if (name.endsWith(marker)) {
    const head = name.slice(0, -marker.length);
    const split = head.lastIndexOf(" - ");
    name = (split > 0 ? head.slice(0, split) : head).trim();
  }
  return `${name} - ${platform} - ${code}`;
}

export function foldChannelReference(draft: OpenBookingCreateDraft): OpenBookingCreateDraft {
  const code = draft.pmsCode.trim();
  if (!code || isOpsBookingCode(code)) return { ...draft, channelCode: "" };
  if (draft.source === "walk_in" || draft.source === "ota") throw new Error("Chọn đúng nền tảng");
  return {
    ...draft,
    origin: "ops",
    pmsCode: "",
    channelCode: code,
    guestName: agentBookingName(draft.guestName, draft.source, code),
    notes: withChannelCode(draft.notes, code),
  };
}

export function openCreateDuplicateKey(draft: OpenBookingCreateDraft) {
  if (draft.origin === "ops" && draft.pmsCode.trim()) {
    return { code: draft.pmsCode.trim(), label: "Mã booking" };
  }
  const channel = draft.channelCode.trim();
  if (!channel) return null;
  return { code: channel, label: "Mã kênh" };
}

export async function openSaleInputFromDraft(draft: OpenBookingCreateDraft): Promise<SaleInput> {
  const rooms = await listRooms();
  const types = await listRoomTypes();
  const typeByName = new Map(types.map((type) => [type.name, type]));
  const roomIds: string[] = [];
  const rates: Record<string, number> = {};
  const dates: Record<string, { checkIn: string; checkOut: string }> = {};
  const adultsByRoom: Record<string, number> = {};
  const childrenByRoom: Record<string, number> = {};
  const breakfasts: Record<string, boolean> = {};
  for (const row of draft.rooms) {
    const room = resolveRoom(rooms, row);
    if (!room) throw new Error(row.roomNumber ? `Không thấy phòng ${normalizeRoomNumber(row.roomNumber)}` : "Không thấy phòng");
    if (roomIds.includes(room.id)) throw new Error(`Phòng ${room.number} bị trùng`);
    roomIds.push(room.id);
    const checkIn = row.checkIn || draft.checkIn;
    const checkOut = row.checkOut || draft.checkOut;
    dates[room.id] = { checkIn, checkOut };
    rates[room.id] = isOtaSource(draft.source) ? 0 : (row.rate ?? catalogRate(typeByName.get(room.type), checkIn));
    if (row.adults != null) adultsByRoom[room.id] = row.adults;
    if (row.children != null) childrenByRoom[room.id] = row.children;
    breakfasts[room.id] = row.breakfast !== false;
  }
  return {
    roomIds,
    guestName: draft.guestName,
    guestPhone: draft.guestPhone,
    source: draft.source,
    origin: draft.origin,
    checkIn: draft.checkIn,
    checkOut: draft.checkOut,
    dates,
    rates,
    rate: Object.values(rates)[0] || 0,
    adultsByRoom,
    childrenByRoom,
    breakfasts,
    deposit: draft.deposit,
    paymentMethod: draft.paymentMethod,
    invoiceRequested: draft.invoiceRequested,
    checkinNow: draft.checkinNow,
    pmsCode: draft.pmsCode,
    notes: draft.notes,
    ...(draft.sourceEmail ? { sourceEmail: draft.sourceEmail } : {}),
    ...(draft.sourceEmailImage ? { sourceEmailImage: draft.sourceEmailImage } : {}),
    ...(draft.otaCommissionValue ? { otaCommissionKind: draft.otaCommissionKind, otaCommissionValue: draft.otaCommissionValue } : {}),
    ...(draft.otaTotal != null ? { otaTotal: draft.otaTotal } : {}),
  };
}

function readBill(record: Record<string, unknown>) {
  const raw = [record.otaTotal, record.totalBill, record.bill, record.total].find((value) => value != null && value !== "");
  return raw == null ? undefined : moneyOf(raw);
}

function parseCommission(record: Record<string, unknown>) {
  const raw = record.otaCommissionValue ?? record.commission;
  if (raw == null || raw === "") return {};
  const kindText = text(record.otaCommissionKind || record.commissionKind).toLowerCase();
  const asText = String(raw);
  const kind = kindText === "percent" || asText.includes("%") ? "percent" : "amount";
  const value = kind === "percent"
    ? Math.min(100, Math.max(0, Math.round(Number(asText.replace("%", "").replace(",", ".")) || 0)))
    : moneyOf(raw);
  if (!value) return {};
  return { otaCommissionKind: kind as "percent" | "amount", otaCommissionValue: value };
}

function collectRoomDrafts(record: Record<string, unknown>, checkIn: string, checkOut: string): OpenBookingRoomDraft[] {
  if (Array.isArray(record.rooms)) {
    return record.rooms
      .filter((row) => row && typeof row === "object")
      .map((row) => roomDraft(row as Record<string, unknown>, checkIn, checkOut));
  }
  const numbers = [
    ...asStringList(record.roomNumbers),
    ...asStringList(record.roomNumber),
    ...asStringList(record.roomId),
    ...asStringList(record.roomIds),
  ];
  if (!numbers.length) return [];
  const sharedRate = record.rate == null ? undefined : moneyOf(record.rate);
  return numbers.map((value) => {
    const looksLikeId = value.startsWith("r-");
    return {
      roomId: looksLikeId ? value : undefined,
      roomNumber: looksLikeId ? undefined : normalizeRoomNumber(value),
      rate: sharedRate,
      checkIn,
      checkOut,
    };
  });
}

function roomDraft(row: Record<string, unknown>, fallbackIn: string, fallbackOut: string): OpenBookingRoomDraft {
  const roomId = text(row.roomId);
  const roomNumber = normalizeRoomNumber(text(row.roomNumber ?? row.room ?? row.number));
  return {
    roomId: roomId || undefined,
    roomNumber: roomNumber || undefined,
    rate: row.rate == null ? undefined : moneyOf(row.rate),
    checkIn: dateOf(row.checkIn ?? row.arrivalDate) || fallbackIn,
    checkOut: dateOf(row.checkOut ?? row.departureDate) || fallbackOut,
    adults: row.adults == null ? undefined : Math.max(1, Math.round(Number(row.adults) || 1)),
    children: row.children == null ? undefined : Math.max(0, Math.round(Number(row.children) || 0)),
    breakfast: row.breakfast == null ? undefined : Boolean(row.breakfast),
  };
}

function resolveRoom(rooms: { id: string; number: string; type: string }[], row: OpenBookingRoomDraft) {
  if (row.roomId) {
    const byId = rooms.find((room) => room.id === row.roomId);
    if (byId) return byId;
  }
  if (row.roomNumber) {
    const number = normalizeRoomNumber(row.roomNumber);
    return rooms.find((room) => room.number === number) || null;
  }
  return null;
}

function text(value: unknown) {
  if (value == null) return "";
  return String(value).trim();
}

function dateOf(value: unknown) {
  const raw = text(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : "";
}

function moneyOf(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.round(value));
  return Math.max(0, parseMoney(String(value ?? "")));
}

function asStringList(value: unknown) {
  if (Array.isArray(value)) return value.map((row) => text(row)).filter(Boolean);
  const single = text(value);
  return single ? [single] : [];
}

export type OpenBookingAmendDraft = {
  guestName: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  breakfast: boolean;
  roomType: string;
  roomCount: number;
  otaTotal: number;
  commission: number;
  commissionKind: "percent" | "amount";
};

export function parseOpenBookingAmend(body: unknown): OpenBookingAmendDraft {
  const record = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const checkIn = dateOf(record.checkIn);
  const checkOut = dateOf(record.checkOut);
  if (!checkIn || !checkOut || checkOut <= checkIn) throw new Error("Ngày nhận / trả không hợp lệ");
  const commissionKind = text(record.commissionKind).toLowerCase() === "percent" ? "percent" : "amount";
  return {
    guestName: text(record.guestName),
    checkIn,
    checkOut,
    adults: Math.max(1, Math.round(Number(record.adults) || 1)),
    children: Math.max(0, Math.round(Number(record.children) || 0)),
    breakfast: record.breakfast !== false,
    roomType: text(record.roomType),
    roomCount: Math.max(1, Math.round(Number(record.roomCount) || 1)),
    otaTotal: moneyOf(record.otaTotal),
    commission: moneyOf(record.commission),
    commissionKind,
  };
}

function guestWithChannel(current: string, nextGuest: string) {
  const suffix = current.match(/(\s+-\s+\S+\s+-\s+\S+)$/)?.[1] || "";
  const base = nextGuest.replace(/(\s+-\s+\S+\s+-\s+\S+)$/, "").trim() || nextGuest.trim();
  return suffix && base ? `${base}${suffix}` : base || current;
}

function roomFree(
  roomId: string,
  checkIn: string,
  checkOut: string,
  busy: { roomId: string; checkIn: string; checkOut: string }[],
  ignore: Set<string>,
) {
  if (ignore.has(roomId)) return true;
  return !busy.some((row) => row.roomId === roomId && rangesOverlap(checkIn, checkOut, row.checkIn, row.checkOut));
}

export async function applyOpenBookingAmend(bookingId: string, draft: OpenBookingAmendDraft) {
  const booking = await getBooking(bookingId);
  if (!booking) throw new Error("Không tìm thấy booking");
  const active = booking.rooms.filter((row) => isActiveSaleStatus(row.status));
  if (!active.length) throw new Error("Booking đã đóng, không sửa");
  const [rooms, types, busy] = await Promise.all([listRooms(), listRoomTypes(), listRoomBusyRanges()]);
  const wantedType = draft.roomType.trim();
  const typeName = types.find((row) => row.name.toLowerCase() === wantedType.toLowerCase())?.name || "";
  const currentIds = new Set(active.map((row) => row.roomId));
  const keepType = !typeName || active.every((row) => (row.room?.type || "") === typeName);
  const keepDates = active.every(
    (row) => roomFree(row.roomId, draft.checkIn, draft.checkOut, busy, currentIds),
  );
  let assigned = active.map((row) => row.roomId);
  if (!keepType || !keepDates || draft.roomCount !== active.length) {
    const poolType = typeName || active[0]?.room?.type || "";
    const pool = rooms
      .filter((room) => room.type === poolType && room.opsStatus !== "ooo")
      .filter((room) => roomFree(room.id, draft.checkIn, draft.checkOut, busy, currentIds))
      .sort((a, b) => a.number.localeCompare(b.number, "vi", { numeric: true }));
    if (pool.length < draft.roomCount) throw new Error(`Không đủ phòng trống hạng ${poolType || wantedType}`);
    assigned = pool.slice(0, draft.roomCount).map((room) => room.id);
  }
  const staying = assigned.slice(0, Math.min(assigned.length, active.length));
  const extra = assigned.slice(active.length);
  const removed = active.slice(assigned.length).map((row) => row.id);
  const adultsEach = Math.max(1, Math.round(draft.adults / Math.max(1, staying.length + extra.length)));
  await updateBooking(openApiActor(), booking.id, {
    guestName: guestWithChannel(booking.guestName, draft.guestName || booking.guestName),
    adults: draft.adults,
    children: draft.children,
    otaTotal: draft.otaTotal || undefined,
    otaCommissionKind: draft.commissionKind,
    otaCommissionValue: draft.commission,
    removedSaleIds: removed,
    assignments: active.slice(0, staying.length).map((row, index) => ({
      saleId: row.id,
      roomId: staying[index] || row.roomId,
      checkIn: draft.checkIn,
      checkOut: draft.checkOut,
      breakfast: draft.breakfast,
      adults: adultsEach,
      children: index === 0 ? draft.children : 0,
    })),
  });
  if (extra.length) {
    const saleId = (await getBooking(booking.id))?.rooms.find((row) => isActiveSaleStatus(row.status))?.id;
    if (!saleId) throw new Error("Không thêm được phòng");
    await addRoomsToBooking(openApiActor(), saleId, extra);
    const next = await getBooking(booking.id);
    if (next) {
      await updateBooking(openApiActor(), next.id, {
        otaTotal: draft.otaTotal || undefined,
        assignments: next.rooms
          .filter((row) => isActiveSaleStatus(row.status))
          .map((row) => ({
            saleId: row.id,
            roomId: row.roomId,
            checkIn: draft.checkIn,
            checkOut: draft.checkOut,
            breakfast: draft.breakfast,
          })),
      });
    }
  }
  return getOpenBooking(booking.id);
}
