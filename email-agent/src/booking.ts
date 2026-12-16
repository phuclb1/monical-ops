import roomTypeMap from "../config/room-type-map.json";

export const OPS_BASE = "https://platform.monicalhoteldalat.com";

const ROOM_TYPE_LINE = /^(standard|deluxe|superior|suite|villa|senior|family|gia dinh|dorm(?:itory)?|triple|twin|vip)\b/;

export type DraftRoom = {
  roomType: string;
  adults: number;
  children: number;
};

export type BookingDraft = {
  id: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  source: string;
  origin: string;
  checkIn: string;
  checkOut: string;
  roomType: string;
  roomNumber: string;
  roomNumbers: string[];
  roomCount: number;
  rooms: DraftRoom[];
  adults: number;
  children: number;
  rate: number;
  total: number;
  nightLines: { date: string; amount: number }[];
  otaTotal: number;
  commission: number;
  commissionKind: "amount" | "percent";
  debt: number;
  cancellationCharge: number;
  pmsCode: string;
  notes: string;
  sourceEmail: string;
  sourceEmailImage: string;
  breakfast: boolean;
  paymentNote: string;
  statusLabel: string;
  roomTypeByNumber: Record<string, string>;
};

type Mail = { subject: string; text: string };

function mailHead(mail: Mail) {
  return `${mail.subject}\n${mail.text.slice(0, 1200)}`;
}

export function isCancelBooking(mail: Mail) {
  return /agoda booking id\s+\d+\s*-\s*cancelled\b|cancel(?:led|lation)?\s+booking|booking\s+(?:has been\s+)?cancel|hủy\s+đặt\s+phòng|huỷ\s+đặt\s+phòng|đặt phòng đã (?:bị\s+)?(?:hủy|huỷ)/i.test(
    mailHead(mail),
  );
}

export function isBookingChange(mail: Mail) {
  return /agoda booking id\s+\d+\s*-\s*amended\b|\bamended\b|modif(?:y|ied|ication)|amend(?:ed)?\s+booking|thay đổi đặt phòng|sửa đặt phòng|cập nhật đặt phòng/i.test(
    mailHead(mail),
  );
}

export function isNewBooking(mail: Mail) {
  if (isCancelBooking(mail) || isBookingChange(mail)) return false;
  return /agoda booking id\s+\d+\s*-\s*confirmed\b|new booking|mã đặt phòng/i.test(mailHead(mail));
}

export function isAgodaMail(mail: Mail) {
  return /\bagoda\b/i.test(`${mail.subject}\n${mail.text}`);
}

export function isBookingMail(mail: Mail) {
  return isAgodaMail(mail) && (isNewBooking(mail) || isCancelBooking(mail) || isBookingChange(mail));
}

export function extractBooking(mail: Mail): BookingDraft | null {
  if (!isBookingMail(mail)) return null;
  const lines = mail.text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const stay = parseStayDates(mail.subject, mail.text);
  const code =
    mail.text.match(/Mã đặt phòng:\s*(\S+)/i)?.[1] ||
    mail.text.match(/Booking ID\s*:?\s*(\d+)/i)?.[1] ||
    subjectCode(mail.subject);
  const codeIndex = lines.findIndex((line) => code && line.includes(code));
  const partyIndex = lines.findIndex((line) => /khách/.test(line) && /phòng/.test(line));
  const guestEmail =
    lines.find((line) => /@/.test(line) && !/maccaldalathotel@gmail\.com|adminmaccal@gmail\.com|agent@monicalhoteldalat\.com/i.test(line)) ||
    "";
  const emailIndex = guestEmail ? lines.indexOf(guestEmail) : -1;
  const benefits = mail.text.match(/Benefits:\s*([^\n]+)/i)?.[1]?.trim() || "";
  const requests = mail.text.match(/Requests:\s*([^\n]+)/i)?.[1]?.trim() || "";
  const paymentNote =
    labeledValue(lines, "Payment Collect") ||
    labeledValue(lines, "Payment Details") ||
    (emailIndex >= 0 ? lines[emailIndex + 2] || "" : "");
  const rooms = extractRooms(lines, mail.text).map((row) => ({ ...row, roomType: cleanRoomType(row.roomType) }));
  const roomType = cleanRoomType(rooms[0]?.roomType || lines.find((line) => ROOM_TYPE_LINE.test(roomTypeKey(line))) || "");
  const adults = Number(
    labeledNumber(lines, "Number of Adults") ||
      mail.text.match(/Người lớn\s+(\d+)/i)?.[1] ||
      mail.text.match(/(\d+)\s+khách/i)?.[1] ||
      rooms.reduce((sum, row) => sum + row.adults, 0) ||
      1,
  );
  const children = Number(
    labeledNumber(lines, "Number of Children") ||
      mail.text.match(/Trẻ em\s+(\d+)/i)?.[1] ||
      rooms.reduce((sum, row) => sum + row.children, 0) ||
      0,
  );
  const roomCount = Math.max(
    labeledNumber(lines, "Number of Rooms") || labeledNumber(lines, "Số phòng") || 0,
    rooms.length,
    1,
  );
  const nightLines = nightlyPrices(lines);
  const stayDates = stayFromNights(stay.checkIn, stay.checkOut, nightLines);
  const checkIn = stayDates.checkIn;
  const checkOut = stayDates.checkOut;
  const total =
    labeledMoney(lines, "Tổng tiền") ||
    labeledMoney(lines, "Tổng tạm tính") ||
    labeledMoney(lines, "Selling Amount") ||
    labeledMoney(lines, "Reference sell rate") ||
    labeledMoney(lines, "Reference Sell") ||
    labeledMoney(lines, "Total Rate") ||
    labeledMoney(lines, "Amount Payable") ||
    labeledMoney(lines, "Booking Value") ||
    moneyNearLabel(mail.text, "Reference sell rate");
  const priced = roomPrice(
    nightLines,
    labeledMoney(lines, "Giá đêm") || labeledMoney(lines, "Giá phòng") || labeledMoney(lines, "Room Rate"),
    total,
    checkIn,
    checkOut,
    mail.text,
  );
  const commission = labeledCommission(lines);
  const cancellationCharge = labeledMoney(lines, "Cancellation Charge") || labeledMoney(lines, "Phí hủy") || labeledMoney(lines, "Phí huỷ");
  const netRate = labeledMoney(lines, "Net rate") || moneyNearLabel(mail.text, "Net rate");
  const debt = netRate || otaDebt(priced.total, commission);
  const firstName = labeledValue(lines, "Customer First Name");
  const lastName = labeledValue(lines, "Customer Last Name");
  const guestName =
    [firstName, lastName].filter(Boolean).join(" ").trim() ||
    labeledValue(lines, "Guest Name") ||
    labeledValue(lines, "Customer Name") ||
    (partyIndex >= 0 ? lines[partyIndex + 1] || "" : "");
  const listedRooms = rooms.length ? rooms : roomType ? [{ roomType, adults: adults || 1, children: children || 0 }] : [];
  const expandedRooms =
    listedRooms.length === 1 && roomCount > 1
      ? Array.from({ length: roomCount }, () => ({ ...listedRooms[0] }))
      : listedRooms;
  return {
    id: "",
    guestName,
    guestEmail,
    guestPhone: "",
    source: channel(emailIndex >= 0 ? lines[emailIndex + 1] || "" : mail.subject),
    origin: "ops",
    checkIn,
    checkOut,
    roomType,
    roomNumber: "",
    roomNumbers: [],
    roomCount,
    rooms: expandedRooms,
    adults: Number.isFinite(adults) && adults > 0 ? adults : 1,
    children: Number.isFinite(children) && children > 0 ? children : 0,
    rate: priced.rate,
    total: priced.total,
    nightLines,
    otaTotal: priced.otaTotal,
    commission: commission.value,
    commissionKind: commission.kind,
    debt,
    cancellationCharge,
    pmsCode: code,
    notes: [benefits && `Benefits: ${benefits}`, requests && `Requests: ${requests}`, paymentNote && `Thu: ${paymentNote}`]
      .filter(Boolean)
      .join("\n"),
    sourceEmail: "",
    sourceEmailImage: "",
    breakfast: /breakfast/i.test(`${benefits}\n${mail.text}`),
    paymentNote,
    statusLabel: codeIndex >= 0 ? lines[codeIndex + 1] || "" : "",
    roomTypeByNumber: {},
  };
}

export function captureSourceEmail(mail: { from: string; to: string; subject: string; text: string }) {
  return [
    `From: ${mail.from}`,
    `To: ${mail.to}`,
    `Subject: ${mail.subject}`,
    "",
    mail.text.trim(),
  ]
    .join("\n")
    .slice(0, 120_000);
}

export function bookingParseLog(kind: "new" | "cancel", draft: BookingDraft) {
  if (kind === "cancel") {
    return {
      kind,
      pmsCode: draft.pmsCode,
      guestName: draft.guestName,
      cancellationCharge: draft.cancellationCharge,
      keepRevenue: draft.cancellationCharge > 0,
      action: draft.cancellationCharge > 0 ? "cancel_keep_revenue" : "cancel",
    };
  }
  return {
    kind,
    pmsCode: draft.pmsCode,
    guestName: draft.guestName,
    checkIn: draft.checkIn,
    checkOut: draft.checkOut,
    total: draft.total,
    roomCount: draft.roomCount,
    rooms: draft.rooms.map((row) => row.roomType),
    commission: draft.commission,
    commissionKind: draft.commissionKind,
    debt: draft.debt,
  };
}

const BOOKING_JSON_SCHEMA = `{
  "isNewBooking": true,
  "isCancelBooking": false,
  "guestName": "",
  "guestEmail": "",
  "guestPhone": "",
  "source": "agoda",
  "checkIn": "YYYY-MM-DD",
  "checkOut": "YYYY-MM-DD",
  "roomCount": 1,
  "rooms": [{ "roomType": "", "adults": 1, "children": 0 }],
  "adults": 1,
  "children": 0,
  "nightlyRate": 0,
  "total": 0,
  "commission": 0,
  "commissionKind": "amount",
  "debt": 0,
  "cancellationCharge": 0,
  "pmsCode": "",
  "breakfast": false,
  "paymentNote": "",
  "notes": "",
  "statusLabel": ""
}`;

export async function extractBookingWithModel(mail: Mail, apiKey: string, fallback: BookingDraft | null) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-6-luna",
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: [
            "You convert hotel OTA booking emails into one JSON object.",
            "Return ONLY JSON matching this shape:",
            BOOKING_JSON_SCHEMA,
            "Rules:",
            "- pmsCode = Agoda/Booking channel id (Booking ID), never an Ops code.",
            "- checkIn/checkOut must be YYYY-MM-DD. checkOut is the leave date (day after the last charged night).",
            "- total = Reference sell rate / Selling Amount / Tổng tiền (integer VND). Ignore .00 decimals.",
            "- commission = absolute Commission/Compensation/Hoa hồng amount (integer VND). Negative signs mean amount commission, still positive number. commissionKind=amount unless clearly percent.",
            "- debt = Net rate if present, else total - commission.",
            "- cancellationCharge = Cancellation Charge integer VND; 0 means free cancel.",
            "- roomCount and rooms[] must cover every room. roomType is the room name only, no adult/child counts.",
            "- source is one of: agoda, booking, traveloka, trip, expedia, airbnb, ezcloud, ota.",
            "- isCancelBooking true for CANCELLED mails; isNewBooking true for CONFIRMED/new booking mails.",
            "- If a field is missing, use empty string, 0, false, or [].",
          ].join("\n"),
        },
        { role: "user", content: mailForModel(mail) },
      ],
    }),
  });
  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    console.log(JSON.stringify({ model: "gpt-6-luna", ok: false, status: response.status, error: errText.slice(0, 300) }));
    return fallback;
  }
  const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const raw = payload.choices?.[0]?.message?.content || "";
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    console.log(JSON.stringify({ model: "gpt-6-luna", ok: false, error: "invalid_json" }));
    return fallback;
  }
  console.log(JSON.stringify({ model: "gpt-6-luna", ok: true, parsed: summarizeModelParse(parsed) }));
  if (parsed.isCancelBooking === true) {
    /* keep going; caller decides cancel vs new from mail kind */
  } else if (parsed.isNewBooking === false && !fallback) {
    return null;
  }
  const base = fallback || emptyDraft();
  const modelRooms = Array.isArray(parsed.rooms)
    ? parsed.rooms
        .map((row) => {
          const item = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
          const roomType = cleanRoomType(text(item.roomType));
          if (!roomType) return null;
          return {
            roomType,
            adults: numberOr(item.adults, 0),
            children: numberOr(item.children, 0),
          };
        })
        .filter((row): row is DraftRoom => Boolean(row))
    : [];
  const total = numberOr(parsed.total, 0) || base.total;
  const commission = Math.abs(numberOr(parsed.commission, 0) || base.commission);
  const commissionKind = text(parsed.commissionKind) === "percent" || (!numberOr(parsed.commission, 0) && base.commissionKind === "percent")
    ? ("percent" as const)
    : ("amount" as const);
  const debt = numberOr(parsed.debt, 0) || otaDebt(total, { kind: commissionKind, value: commission }) || base.debt;
  const roomType = cleanRoomType(text(parsed.roomType) || modelRooms[0]?.roomType || base.roomType);
  const roomCount = Math.max(numberOr(parsed.roomCount, 0), modelRooms.length, base.roomCount, roomType ? 1 : 0, 1);
  const rooms =
    modelRooms.length > 0
      ? modelRooms.length === 1 && roomCount > 1
        ? Array.from({ length: roomCount }, () => ({ ...modelRooms[0] }))
        : modelRooms
      : base.rooms.length
        ? base.rooms
        : roomType
          ? Array.from({ length: roomCount }, () => ({
              roomType,
              adults: numberOr(parsed.adults, base.adults || 1),
              children: numberOr(parsed.children, base.children),
            }))
          : [];
  return {
    ...base,
    guestName: text(parsed.guestName) || base.guestName,
    guestEmail: text(parsed.guestEmail) || base.guestEmail,
    guestPhone: text(parsed.guestPhone) || base.guestPhone,
    source: preferBookingSource(text(parsed.source), base.source),
    checkIn: dateOr(text(parsed.checkIn), base.checkIn),
    checkOut: dateOr(text(parsed.checkOut), base.checkOut),
    roomType,
    roomCount,
    rooms,
    adults: numberOr(parsed.adults, base.adults || 1),
    children: numberOr(parsed.children, base.children),
    rate: numberOr(parsed.nightlyRate, numberOr(parsed.rate, 0)) || base.rate,
    total,
    commission,
    commissionKind,
    debt,
    cancellationCharge:
      parsed.cancellationCharge == null || parsed.cancellationCharge === ""
        ? base.cancellationCharge
        : numberOr(parsed.cancellationCharge, 0),
    otaTotal: total || base.otaTotal,
    pmsCode: text(parsed.pmsCode) || base.pmsCode,
    notes: text(parsed.notes) || base.notes,
    breakfast: typeof parsed.breakfast === "boolean" ? parsed.breakfast : base.breakfast,
    paymentNote: text(parsed.paymentNote) || base.paymentNote,
    statusLabel: text(parsed.statusLabel) || base.statusLabel,
  };
}

function mailForModel(mail: Mail) {
  const textBody = mail.text || "";
  const keyLines =
    textBody.match(
      /(?:Booking ID|Customer First Name|Customer Last Name|Guest Name|Check[- ]?in|Check[- ]?out|Arrival|Departure|Number of Rooms|Room Type|Reference sell rate|Selling Amount|Net rate|Commission|Compensation|Cancellation Charge|Tổng tiền|Hoa hồng|Mã đặt phòng|Người lớn|Trẻ em)[^\n]{0,160}/gi,
    ) || [];
  const nightLines =
    textBody.match(
      /(?:January|February|March|April|May|June|July|August|September|October|November|December|\d{1,2}\s+tháng)[^\n]{0,40}VND[^\n]{0,40}/gi,
    ) || [];
  if (textBody.length <= 14000) {
    return [`Subject: ${mail.subject}`, textBody, "--- KEY LINES ---", ...keyLines, ...nightLines].filter(Boolean).join("\n");
  }
  return [
    `Subject: ${mail.subject}`,
    textBody.slice(0, 7000),
    "--- KEY LINES ---",
    ...keyLines,
    ...nightLines,
    "--- TAIL ---",
    textBody.slice(-4000),
  ].join("\n");
}

function summarizeModelParse(parsed: Record<string, unknown>) {
  return {
    guestName: text(parsed.guestName),
    checkIn: text(parsed.checkIn),
    checkOut: text(parsed.checkOut),
    total: numberOr(parsed.total, 0),
    commission: numberOr(parsed.commission, 0),
    debt: numberOr(parsed.debt, 0),
    roomCount: numberOr(parsed.roomCount, 0),
    pmsCode: text(parsed.pmsCode),
    cancellationCharge: numberOr(parsed.cancellationCharge, 0),
  };
}

export function askText(draft: BookingDraft) {
  return `${draftText(draft)}\n\nCó cần check phòng trống trên Ops trước không?`;
}

export function cancelText(draft: BookingDraft, ops: OpsBookingRef | null = null) {
  const charge = draft.cancellationCharge || 0;
  if (charge > 0) {
    return [
      "Huỷ có phí — vẫn tính doanh thu",
      `Khách: ${draft.guestName || "(chưa rõ)"}`,
      `Mã: ${draft.pmsCode || "(chưa rõ)"}`,
      `Kênh: ${draft.source || "(chưa rõ)"}`,
      `Nhận: ${draft.checkIn || "?"} → Trả: ${draft.checkOut || "?"}`,
      `Hạng: ${draft.roomType || "(chưa rõ)"}`,
      `Cancellation Charge: ${formatVnd(charge)}`,
      "Phí huỷ > 0 nên không huỷ Ops (giữ doanh thu).",
      ops ? `Ops: ${OPS_BASE}/sales/bookings/${ops.id}` : "Chưa thấy booking này trên Ops.",
    ]
      .filter(Boolean)
      .join("\n");
  }
  return [
    "Huỷ booking",
    `Khách: ${draft.guestName || "(chưa rõ)"}`,
    `Mã: ${draft.pmsCode || "(chưa rõ)"}`,
    `Kênh: ${draft.source || "(chưa rõ)"}`,
    `Nhận: ${draft.checkIn || "?"} → Trả: ${draft.checkOut || "?"}`,
    `Hạng: ${draft.roomType || "(chưa rõ)"}`,
    "Cancellation Charge: 0 VND",
    ops ? `Tôi sẽ huỷ mã Ops ${ops.code}. Bấm xác nhận để huỷ.` : "Chưa thấy booking này trên Ops, không có gì để huỷ.",
    ops ? `Ops: ${OPS_BASE}/sales/bookings/${ops.id}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function canCancelOps(draft: BookingDraft) {
  return (draft.cancellationCharge || 0) <= 0;
}

export function offerRoomsText(draft: BookingDraft, groups: { type: string; rooms: string[] }[], note = "") {
  const lines = groups.map((group) => `${group.type}: ${group.rooms.length ? group.rooms.join(", ") : "hết"}`);
  const canPick = groups.some((group) => group.rooms.length);
  return [draftText(draft), note, ...lines, canPick ? "Chọn một phòng để sửa draft." : ""]
    .filter(Boolean)
    .join("\n");
}

export function pickedText(draft: BookingDraft) {
  const rooms = draftRoomNumbers(draft);
  const need = Math.max(1, draft.roomCount || rooms.length || 1);
  if (rooms.length < need) {
    return `${draftText(draft)}\nĐã chọn ${rooms.join(", ") || "(chưa có)"}.\nChọn tiếp phòng ${rooms.length + 1}/${need}.`;
  }
  return `${draftText(draft)}\nĐã gắn phòng ${rooms.join(", ")} vào draft.`;
}

export function createdText(draft: BookingDraft, id: string, opsCode = "") {
  const rooms = draftRoomNumbers(draft).join(", ") || draft.roomNumber || "(không có)";
  return `Đã tạo booking ${id} trên Ops.\nKhách: ${draft.guestName}\nMã Ops: ${opsCode || "(Ops cấp khi lưu)"}\nMã kênh: ${draft.pmsCode || "(không có)"}\nPhòng: ${rooms}\n${OPS_BASE}/sales/bookings/${id}`;
}

export function draftRoomNumbers(draft: BookingDraft) {
  if (draft.roomNumbers?.length) return draft.roomNumbers.filter(Boolean);
  return draft.roomNumber ? [draft.roomNumber] : [];
}

export function roomsNeeded(draft: BookingDraft) {
  return Math.max(1, draft.roomCount || draft.rooms.length || 1);
}

export function replyAction(text: string) {
  const value = text.trim().toLowerCase();
  if (/^(có|co|check|kiểm tra|kiem tra)$/.test(value)) return "check";
  if (/^(không|khong|không cần|khong can|skip|bỏ qua|bo qua)$/.test(value)) return "skip";
  if (/^(ok|ổn|on|tạo|tao|xác nhận|xac nhan|yes|đồng ý|dong y)$/.test(value)) return "create";
  if (/^(huỷ|huy|hủy|cancel|thôi|thoi)$/.test(value)) return "cancel";
  if (/^\d{2,4}$/.test(value)) return "room";
  return "";
}

export type CatalogType = { type: string; code: string; rooms: string[] };

export type RoomCatalog = {
  ok: boolean;
  error: string;
  types: CatalogType[];
};

export async function roomCatalog(token: string, from: string, to: string): Promise<RoomCatalog> {
  if (!token) return { ok: false, error: "Chưa có token Open API, chưa check được phòng trống.", types: [] };
  const url = new URL(`${OPS_BASE}/api/open/availability`);
  url.searchParams.set("from", from);
  url.searchParams.set("to", to);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    types?: { type?: string; code?: string; rooms?: string[] }[];
  };
  if (!response.ok || !payload.ok) {
    return { ok: false, error: payload.error || `Open API HTTP ${response.status}`, types: [] };
  }
  return {
    ok: true,
    error: "",
    types: (payload.types || []).map((row) => ({
      type: row.type || "",
      code: row.code || "",
      rooms: row.rooms || [],
    })),
  };
}

export function roomTypeKey(value: string) {
  let text = value
    .replace(/,/g, " ")
    .replace(/\s+\d+\s+\d*\s*adults?\b.*$/i, "")
    .replace(/\s+\d+\s*adults?\b.*$/i, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/đ/g, "d")
    .replace(/^\s*phong\s+/, "")
    .trim();
  const parts = text.split(/\s+-\s+/);
  if (parts.length > 1) {
    const rest = parts.slice(1).join(" ");
    const ratePlan = /\b(\d+\s*days?|non.?refundable|breakfast|prepay|pay\s*later|free\s*cancellation|refundable)\b/i.test(rest);
    text = ratePlan ? parts[0] : parts.join(" ");
  }
  return text.replace(/\s+/g, " ").trim();
}

export function exactCatalogType(wanted: string, types: CatalogType[]) {
  const key = roomTypeKey(wanted);
  if (!key) return null;
  return types.find((row) => roomTypeKey(row.type) === key || roomTypeKey(row.code) === key) || null;
}

export function mappedCatalogType(wanted: string, types: CatalogType[], map: Record<string, string> = roomTypeMap) {
  const key = roomTypeKey(wanted);
  if (!key) return null;
  const exact = Object.entries(map).find(([ota]) => roomTypeKey(ota) === key)?.[1] || "";
  if (exact) return exactCatalogType(exact, types);
  const prefix = Object.entries(map)
    .map(([ota, target]) => ({ ota: roomTypeKey(ota), target }))
    .filter((row) => row.ota && row.target && (key === row.ota || key.startsWith(`${row.ota} `)))
    .sort((a, b) => b.ota.length - a.ota.length)[0];
  return prefix ? exactCatalogType(prefix.target, types) : null;
}

export function catalogTypeFor(wanted: string, types: CatalogType[]) {
  return mappedCatalogType(wanted, types) || exactCatalogType(wanted, types);
}

export function unmappedRoomTypeText(wanted: string) {
  return `OTA ghi "${wanted || "(không rõ)"}". Chưa có trong room-type-map.json, chọn phòng cụ thể bên dưới.`;
}

export function sortRoomsLowToHigh(rooms: string[]) {
  return [...rooms].sort((a, b) => {
    const left = Number(String(a).replace(/\D/g, "")) || 0;
    const right = Number(String(b).replace(/\D/g, "")) || 0;
    return left - right || String(a).localeCompare(String(b));
  });
}

export function suggestRoomsForDraft(draft: BookingDraft, types: CatalogType[]) {
  const need = roomsNeeded(draft);
  const taken = new Set<string>();
  const suggested: string[] = [];
  const alternatives: string[] = [];
  let opsType = "";
  for (let index = 0; index < need; index += 1) {
    const wanted = draft.rooms[index]?.roomType || draft.roomType;
    const matched = catalogTypeFor(wanted, types);
    if (!matched) {
      return { ok: false as const, opsType: "", suggested, alternatives, wanted, error: unmappedRoomTypeText(wanted) };
    }
    if (!opsType) opsType = matched.type;
    const free = sortRoomsLowToHigh(matched.rooms.filter((room) => !taken.has(room)));
    if (!free.length) {
      return {
        ok: false as const,
        opsType,
        suggested,
        alternatives: sortRoomsLowToHigh(matched.rooms),
        wanted,
        error: `Hết phòng trống hạng ${matched.type} cho ${draft.checkIn} → ${draft.checkOut}.`,
      };
    }
    const pick = free[0];
    taken.add(pick);
    suggested.push(pick);
    for (const room of free.slice(1)) {
      if (!alternatives.includes(room)) alternatives.push(room);
    }
  }
  return {
    ok: true as const,
    opsType,
    suggested,
    alternatives: sortRoomsLowToHigh(alternatives.filter((room) => !suggested.includes(room))),
    wanted: draft.roomType,
    error: "",
  };
}

export function suggestText(draft: BookingDraft, opsType: string, alternatives: string[]) {
  const rooms = draftRoomNumbers(draft);
  return [
    draftText(draft),
    `Map hạng: ${draft.roomType || "(OTA)"} → ${opsType || "(Ops)"}`,
    `Gợi ý phòng (tầng thấp → cao): ${rooms.join(", ") || "(chưa có)"}`,
    alternatives.length ? `Phòng cùng hạng còn trống: ${alternatives.slice(0, 12).join(", ")}` : "Không còn phòng cùng hạng để đổi.",
    "Bấm tạo trên Ops, hoặc đổi sang phòng khác trong cùng hạng.",
  ]
    .filter(Boolean)
    .join("\n");
}

export async function createOpsBooking(token: string, draft: BookingDraft) {
  const response = await fetch(`${OPS_BASE}/api/open/bookings`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      guestName: draft.guestName,
      guestPhone: draft.guestPhone,
      source: draft.source,
      origin: "ops",
      checkIn: draft.checkIn,
      checkOut: draft.checkOut,
      ...(draft.pmsCode ? { pmsCode: draft.pmsCode } : {}),
      notes: draft.notes,
      ...(draft.sourceEmail ? { sourceEmail: draft.sourceEmail } : {}),
      ...(draft.sourceEmailImage ? { sourceEmailImage: draft.sourceEmailImage } : {}),
      deposit: 0,
      paymentMethod: "cash",
      ...(otaChannel(draft.source)
        ? {
            otaTotal: draft.otaTotal || draft.total || undefined,
            otaCommissionKind: draft.commission ? draft.commissionKind : undefined,
            otaCommissionValue: draft.commission || undefined,
          }
        : {}),
      rooms: draftRoomNumbers(draft).map((roomNumber, index) => ({
        roomNumber,
        ...(otaChannel(draft.source) ? {} : { rate: draft.rate || undefined }),
        adults: draft.rooms[index]?.adults || (index === 0 ? draft.adults : Math.max(1, Math.floor(draft.adults / Math.max(1, draftRoomNumbers(draft).length)))),
        children: draft.rooms[index]?.children || (index === 0 ? draft.children : 0),
        breakfast: draft.breakfast,
      })),
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    booking?: { id?: string; pmsCode?: string | null };
  };
  if (!response.ok || !payload.ok || !payload.booking?.id) {
    throw new Error(payload.error || `Ops HTTP ${response.status}`);
  }
  return { id: payload.booking.id, pmsCode: payload.booking.pmsCode || "" };
}

export type OpsBookingRef = { id: string; code: string };

export type OpsBookingRoom = {
  saleId: string;
  roomNumber: string | null;
  roomType: string | null;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  breakfast: boolean;
};

export type OpsBookingDetail = OpsBookingRef & {
  guestName: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  total: number;
  rooms: OpsBookingRoom[];
};

export async function existingOpsBooking(token: string, pmsCode: string): Promise<OpsBookingRef | null> {
  const booking = await loadOpsBooking(token, pmsCode);
  return booking ? { id: booking.id, code: booking.code } : null;
}

export async function loadOpsBooking(token: string, pmsCode: string): Promise<OpsBookingDetail | null> {
  if (!token || !pmsCode) return null;
  const response = await fetch(`${OPS_BASE}/api/open/bookings?pmsCode=${encodeURIComponent(pmsCode)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as {
    booking?: {
      id?: string;
      pmsCode?: string | null;
      guestName?: string;
      checkIn?: string;
      checkOut?: string;
      adults?: number;
      children?: number;
      total?: number;
      rooms?: OpsBookingRoom[];
    };
  };
  const booking = payload.booking;
  if (!booking?.id) return null;
  return {
    id: booking.id,
    code: booking.pmsCode || booking.id,
    guestName: booking.guestName || "",
    checkIn: booking.checkIn || "",
    checkOut: booking.checkOut || "",
    adults: Number(booking.adults) || 0,
    children: Number(booking.children) || 0,
    total: Number(booking.total) || 0,
    rooms: booking.rooms || [],
  };
}

export function guestBaseName(name: string) {
  return name.replace(/\s+-\s+\S+\s+-\s+\S+$/i, "").trim() || name.trim();
}

export function amendChanges(ops: OpsBookingDetail, draft: BookingDraft, opsType = "") {
  const rows: string[] = [];
  const push = (label: string, before: string, after: string) => {
    if (before !== after) rows.push(`${label}: ${before || "—"} → ${after || "—"}`);
  };
  push("Khách", guestBaseName(ops.guestName), guestBaseName(draft.guestName));
  push("Nhận", ops.checkIn, draft.checkIn);
  push("Trả", ops.checkOut, draft.checkOut);
  push("Người lớn", String(ops.adults || 0), String(draft.adults || 0));
  push("Trẻ em", String(ops.children || 0), String(draft.children || 0));
  const opsTypes = [...new Set(ops.rooms.map((row) => row.roomType || "").filter(Boolean))].join(" · ");
  if (opsType) push("Hạng", opsTypes, opsType);
  else if (draft.roomType) push("Hạng OTA", opsTypes, draft.roomType);
  push("Số phòng", String(ops.rooms.length || 0), String(draft.roomCount || draft.rooms.length || 0));
  const nextTotal = draft.otaTotal || draft.total;
  if (nextTotal) push("Tổng", String(ops.total || 0), String(nextTotal));
  const opsBreakfast = ops.rooms.some((row) => row.breakfast);
  if (opsBreakfast !== Boolean(draft.breakfast)) push("Ăn sáng", opsBreakfast ? "Có" : "Không", draft.breakfast ? "Có" : "Không");
  return rows;
}

export function amendText(draft: BookingDraft, ops: OpsBookingDetail | null, changes: string[]) {
  if (!ops) return `Agoda sửa booking ${draft.pmsCode}. Chưa thấy booking này trên Ops, không sửa được.`;
  const head = [`Agoda sửa booking ${draft.pmsCode}`, `Mã Ops: ${ops.code}`, `Khách: ${ops.guestName}`];
  if (!changes.length) return [...head, "Không thấy thay đổi so với Ops."].join("\n");
  return [...head, "Thay đổi:", ...changes.map((row) => `· ${row}`), "Bấm xác nhận để sửa booking trên Ops."].join("\n");
}

export async function amendOpsBooking(
  token: string,
  id: string,
  draft: BookingDraft,
  opsType: string,
): Promise<OpsBookingRef> {
  const response = await fetch(`${OPS_BASE}/api/open/bookings/${encodeURIComponent(id)}/amend`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      guestName: draft.guestName,
      checkIn: draft.checkIn,
      checkOut: draft.checkOut,
      adults: draft.adults,
      children: draft.children,
      breakfast: draft.breakfast,
      roomType: opsType || draft.roomType,
      roomCount: draft.roomCount || draft.rooms.length || 1,
      otaTotal: draft.otaTotal || draft.total,
      commission: draft.commission,
      commissionKind: draft.commissionKind,
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    booking?: { id?: string; pmsCode?: string | null };
  };
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || `Ops HTTP ${response.status}`);
  }
  return { id, code: payload.booking?.pmsCode || id };
}

export async function cancelOpsBooking(
  token: string,
  id: string,
  email?: { sourceEmail?: string; sourceEmailImage?: string },
): Promise<OpsBookingRef> {
  const response = await fetch(`${OPS_BASE}/api/open/bookings/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      sourceEmail: email?.sourceEmail || "",
      sourceEmailImage: email?.sourceEmailImage || "",
    }),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    booking?: { id?: string; pmsCode?: string | null };
  };
  if (!response.ok || !payload.ok) {
    throw new Error(payload.error || `Ops HTTP ${response.status}`);
  }
  return { id, code: payload.booking?.pmsCode || id };
}

function subjectCode(subject: string) {
  return (
    subject.match(/agoda booking id\s+(\d+)/i)?.[1] ||
    subject.match(/\b(\d{6,}_[A-Z0-9]+)\b/i)?.[1] ||
    subject.match(/\b(\d{8,})\b/)?.[1] ||
    ""
  );
}

function draftText(draft: BookingDraft) {
  return [
    "Draft booking",
    `Khách: ${draft.guestName || "(chưa rõ)"}`,
    draft.guestEmail ? `Email: ${draft.guestEmail}` : "",
    `Mã: ${draft.pmsCode || "(chưa rõ)"}`,
    `Kênh: ${draft.source || "(chưa rõ)"}`,
    draft.statusLabel ? `Trạng thái: ${draft.statusLabel}` : "",
    `Nhận: ${draft.checkIn || "?"} → Trả: ${draft.checkOut || "?"}`,
    `Số phòng: ${draft.roomCount || draft.rooms.length || 1}`,
    `Hạng: ${draft.rooms.length ? draft.rooms.map((row) => row.roomType).join(" | ") : draft.roomType || "(chưa rõ)"}`,
    draftRoomNumbers(draft).length ? `Phòng: ${draftRoomNumbers(draft).join(", ")}` : draft.roomNumber ? `Phòng: ${draft.roomNumber}` : "",
    `Khách ở: ${draft.adults} người lớn, ${draft.children} trẻ em`,
    ...(draft.nightLines || []).map((row) => `${row.date}: ${formatVnd(row.amount)}`),
    draft.rate ? `Giá/đêm: ${formatVnd(draft.rate)}` : "",
    draft.total ? `Tổng: ${formatVnd(draft.total)}` : "",
    draft.commission ? `Hoa hồng: ${draft.commissionKind === "percent" ? `${draft.commission}%` : formatVnd(draft.commission)}` : "",
    draft.debt ? `Công nợ: ${formatVnd(draft.debt)}` : "",
    draft.cancellationCharge ? `Cancellation Charge: ${formatVnd(draft.cancellationCharge)}` : "",
    draft.paymentNote ? `Thu: ${draft.paymentNote}` : "",
    draft.breakfast ? "Ăn sáng: có" : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function websiteDraft(input: {
  guestName: string;
  guestPhone: string;
  guestEmail: string;
  checkIn: string;
  checkOut: string;
  roomType: string;
  adults: number;
  children: number;
  rate: number;
  notes: string;
}): BookingDraft {
  const nights = stayNights(input.checkIn, input.checkOut);
  const roomTotal = input.rate && nights ? input.rate * nights : 0;
  return {
    ...emptyDraft(),
    guestName: input.guestName,
    guestPhone: input.guestPhone,
    guestEmail: input.guestEmail,
    source: "ezcloud",
    origin: "ops",
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    roomType: input.roomType,
    roomCount: 1,
    rooms: input.roomType ? [{ roomType: input.roomType, adults: input.adults, children: input.children }] : [],
    adults: input.adults,
    children: input.children,
    rate: input.rate,
    total: roomTotal,
    otaTotal: roomTotal,
    notes: [input.notes.trim(), "Đặt từ website monicalhoteldalat.com"].filter(Boolean).join("\n"),
    statusLabel: "Website",
    paymentNote: "Thu tại khách sạn",
  };
}

function emptyDraft(): BookingDraft {
  return {
    id: "",
    guestName: "",
    guestEmail: "",
    guestPhone: "",
    source: "ota",
    origin: "ops",
    checkIn: "",
    checkOut: "",
    roomType: "",
    roomNumber: "",
    roomNumbers: [],
    roomCount: 1,
    rooms: [],
    adults: 1,
    children: 0,
    rate: 0,
    total: 0,
    nightLines: [],
    otaTotal: 0,
    commission: 0,
    commissionKind: "amount",
    debt: 0,
    cancellationCharge: 0,
    pmsCode: "",
    notes: "",
    sourceEmail: "",
    sourceEmailImage: "",
    breakfast: false,
    paymentNote: "",
    statusLabel: "",
    roomTypeByNumber: {},
  };
}

export function preferBookingSource(primary: string, fallback: string) {
  const picked = channel(primary);
  const base = channel(fallback);
  return picked !== "ota" ? picked : base;
}

function channel(value: string) {
  const compact = value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (compact.includes("agoda")) return "agoda";
  if (compact.includes("booking")) return "booking";
  if (compact.includes("traveloka")) return "traveloka";
  if (compact.includes("trip") || compact.includes("ctrip")) return "trip";
  if (compact.includes("expedia")) return "expedia";
  if (compact.includes("airbnb")) return "airbnb";
  if (compact.includes("ezcloud")) return "ezcloud";
  return "ota";
}

function nightlyPrices(lines: string[]) {
  const rows: { date: string; amount: number }[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/reference sell|net rate|commission|compensation|cancellation charge/i.test(line)) continue;
    const vi = line.match(/^(\d{1,2})\s+tháng\s+(\d{1,2}),?\s+(\d{4})\b/i);
    if (vi && !line.includes(" - ")) {
      const amount = money(line) || money(lines[index + 1] || "");
      if (amount && (/vnd|đ/i.test(line) || /vnd|đ/i.test(lines[index + 1] || ""))) {
        rows.push({ date: isoDate(Number(vi[3]), Number(vi[2]), Number(vi[1])), amount });
      }
      continue;
    }
    const en = line.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/);
    if (!en) continue;
    const month = monthMap()[en[1].toLowerCase()];
    if (!month) continue;
    const amount = money(line) || money(lines[index + 1] || "");
    if (!amount || (!/vnd|đ/i.test(line) && !/vnd|đ/i.test(lines[index + 1] || ""))) continue;
    rows.push({ date: isoDate(Number(en[3]), month, Number(en[2])), amount });
  }
  return rows;
}

function stayFromNights(checkIn: string, checkOut: string, nightLines: { date: string; amount: number }[]) {
  if (!nightLines.length) return { checkIn, checkOut };
  const first = nightLines[0].date;
  const last = nightLines[nightLines.length - 1].date;
  const inferredOut = addDays(last, 1);
  return {
    checkIn: checkIn || first,
    checkOut: !checkOut || checkOut <= (checkIn || first) || checkOut === last ? inferredOut : checkOut,
  };
}

function addDays(iso: string, days: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const at = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(at)) return "";
  return new Date(at + days * 86_400_000).toISOString().slice(0, 10);
}

function cleanRoomType(value: string) {
  return value
    .replace(/\s+\d+\s+\d+\s*Adults?\b.*$/i, "")
    .replace(/\s+\d+\s+Adults?\b.*$/i, "")
    .replace(/\s+\d+\s+\d+\s*$/g, "")
    .trim();
}

function otaChannel(source: string) {
  return ["booking", "agoda", "traveloka", "trip", "expedia", "airbnb", "ota"].includes(source);
}

function roomPrice(
  nightLines: { date: string; amount: number }[],
  labeledNight: number,
  total: number,
  checkIn: string,
  checkOut: string,
  text: string,
) {
  const stay = stayNights(checkIn, checkOut) || Number(text.match(/(\d+)\s+đêm/i)?.[1] || 0);
  const span = Math.max(stay, nightLines.length, 1);
  if (total) return { rate: splitNightly(total, span), total, otaTotal: total };
  if (nightLines.length > 1 && new Set(nightLines.map((row) => row.amount)).size > 1) {
    const sum = nightLines.reduce((sum, row) => sum + row.amount, 0);
    return { rate: splitNightly(sum, nightLines.length), total: sum, otaTotal: sum };
  }
  if (nightLines.length) {
    const rate = nightLines[0].amount;
    return { rate, total: rate * span, otaTotal: rate * span };
  }
  if (labeledNight) {
    return { rate: labeledNight, total: labeledNight * span, otaTotal: labeledNight * span };
  }
  return { rate: 0, total: 0, otaTotal: 0 };
}

function looksLikeMoney(value: string) {
  return /vnd|\bđ\b|\d{1,3}([.,]\d{3}){1,}|\d+[.,]\d{2}\b/i.test(value);
}

function labeledMoney(lines: string[], label: string) {
  const pattern = new RegExp(`^${label}\\b(.*)$`, "i");
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(pattern);
    if (!match) continue;
    const inline = match[1] || "";
    if (looksLikeMoney(inline)) return money(inline);
    const next = lines[index + 1] || "";
    if (looksLikeMoney(next)) return money(next);
    return 0;
  }
  return 0;
}

function moneyNearLabel(text: string, label: string) {
  const pattern = new RegExp(`${label}[^\\n]{0,80}?(VND\\s*[-\\d.,]+|[-\\d.,]+\\s*VND)`, "i");
  const match = text.match(pattern);
  return match ? money(match[1]) : 0;
}

function labeledCommission(lines: string[]) {
  for (const label of ["Hoa hồng", "Commission", "Compensation"]) {
    const pattern = new RegExp(`^${label}\\b(.*)$`, "i");
    for (let index = 0; index < lines.length; index += 1) {
      const match = lines[index].match(pattern);
      if (!match) continue;
      if (/remuneration|facilitating the reservation|indicated is/i.test(lines[index])) continue;
      const raw = (match[1] || "").trim();
      const next = (lines[index + 1] || "").trim();
      const picked = /vnd|%|\d/.test(raw) ? raw : next;
      if (picked.includes("%")) {
        const value = Math.min(100, Math.max(0, Math.round(Number(picked.replace("%", "").replace(",", ".")) || 0)));
        return { kind: "percent" as const, value };
      }
      const value = money(picked);
      if (value) return { kind: "amount" as const, value };
    }
  }
  return { kind: "amount" as const, value: 0 };
}

function labeledValue(lines: string[], label: string) {
  const pattern = new RegExp(`^${label}\\s*:?\\s*(.*)$`, "i");
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(pattern);
    if (!match) continue;
    const inline = (match[1] || "").trim();
    if (inline) return inline;
    return (lines[index + 1] || "").trim();
  }
  return "";
}

function labeledNumber(lines: string[], label: string) {
  const raw = labeledValue(lines, label);
  const value = Number(raw.replace(/[^\d]/g, ""));
  return Number.isFinite(value) ? value : 0;
}

function otaDebt(total: number, commission: { kind: "amount" | "percent"; value: number }) {
  if (!total) return 0;
  if (commission.kind === "percent") {
    const amount = Math.round((total * Math.min(100, Math.max(0, commission.value))) / 100);
    return Math.max(0, total - amount);
  }
  return Math.max(0, total - Math.max(0, commission.value));
}

function monthMap() {
  return {
    january: 1,
    february: 2,
    march: 3,
    april: 4,
    may: 5,
    june: 6,
    july: 7,
    august: 8,
    september: 9,
    october: 10,
    november: 11,
    december: 12,
  } as Record<string, number>;
}

function parseDateToken(raw: string) {
  const value = raw.trim();
  const vi = value.match(/^(\d{1,2})\s+tháng\s+(\d{1,2}),?\s+(\d{4})$/i);
  if (vi) return isoDate(Number(vi[3]), Number(vi[2]), Number(vi[1]));
  const en1 = value.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (en1) {
    const month = monthMap()[en1[1].toLowerCase()];
    return month ? isoDate(Number(en1[3]), month, Number(en1[2])) : "";
  }
  const en2 = value.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
  if (en2) {
    const month = monthMap()[en2[2].toLowerCase()];
    return month ? isoDate(Number(en2[3]), month, Number(en2[1])) : "";
  }
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  return "";
}

function labeledDate(blob: string, labels: string[]) {
  for (const label of labels) {
    const pattern = new RegExp(`${label}\\s*:?\\s*([^\\n\\/]+)`, "i");
    const match = blob.match(pattern);
    if (!match) continue;
    const parsed = parseDateToken(match[1]);
    if (parsed) return parsed;
  }
  return "";
}

function englishDates(text: string) {
  const rows: string[] = [];
  for (const match of text.matchAll(/\b([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/g)) {
    const month = monthMap()[match[1].toLowerCase()];
    if (!month) continue;
    rows.push(isoDate(Number(match[3]), month, Number(match[2])));
  }
  for (const match of text.matchAll(/\b(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\b/g)) {
    const month = monthMap()[match[2].toLowerCase()];
    if (!month) continue;
    rows.push(isoDate(Number(match[3]), month, Number(match[1])));
  }
  return rows.filter(Boolean);
}

function vietnameseDates(text: string) {
  return [...text.matchAll(/(\d{1,2})\s+tháng\s+(\d{1,2}),?\s+(\d{4})/gi)].map((match) =>
    isoDate(Number(match[3]), Number(match[2]), Number(match[1])),
  );
}

export function parseStayDates(subject: string, text: string) {
  const blob = `${subject}\n${text}`;
  const checkIn =
    labeledDate(blob, ["Check[- ]?in(?:\\s*Date)?", "Arrival(?:\\s*Date)?", "Nhận phòng", "Ngày nhận"]) || "";
  const checkOut =
    labeledDate(blob, ["Check[- ]?out(?:\\s*Date)?", "Departure(?:\\s*Date)?", "Trả phòng", "Ngày trả"]) || "";
  if (checkIn && checkOut) return { checkIn, checkOut };
  const dates = [...vietnameseDates(blob), ...englishDates(blob)].filter(Boolean);
  const unique = [...new Set(dates)];
  unique.sort();
  return {
    checkIn: checkIn || unique[0] || "",
    checkOut: checkOut || unique[1] || unique[unique.length - 1] || "",
  };
}

function extractRooms(lines: string[], text: string): DraftRoom[] {
  const rooms: DraftRoom[] = [];
  const counted = text.match(/(\d+)\s*x\s+([A-Za-zÀ-ỹ][^\n,]{2,80})/gi) || [];
  for (const row of counted) {
    const match = row.match(/(\d+)\s*x\s+(.+)/i);
    if (!match) continue;
    const count = Math.min(20, Number(match[1]) || 0);
    const roomType = match[2].trim();
    if (!count || !ROOM_TYPE_LINE.test(roomTypeKey(roomType))) continue;
    for (let index = 0; index < count; index += 1) rooms.push({ roomType, adults: 0, children: 0 });
  }
  if (rooms.length) return rooms;
  for (const line of lines) {
    const typed = line.match(/^(?:Room\s*Type|Hạng phòng|Loại phòng)\s*:?\s*(.+)$/i);
    if (typed?.[1]?.trim()) {
      rooms.push({ roomType: typed[1].trim(), adults: 0, children: 0 });
      continue;
    }
    if (/^Phòng\b/i.test(line) && ROOM_TYPE_LINE.test(roomTypeKey(line))) {
      rooms.push({ roomType: line, adults: 0, children: 0 });
    }
  }
  if (rooms.length) return rooms;
  const fallback = lines.find((line) => ROOM_TYPE_LINE.test(roomTypeKey(line)));
  return fallback ? [{ roomType: fallback, adults: 0, children: 0 }] : [];
}

function stayNights(checkIn: string, checkOut: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkIn) || !/^\d{4}-\d{2}-\d{2}$/.test(checkOut)) return 0;
  const start = Date.parse(`${checkIn}T00:00:00Z`);
  const end = Date.parse(`${checkOut}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round((end - start) / 86_400_000);
}

function splitNightly(total: number, nights: number) {
  if (nights <= 1) return total;
  return Math.floor(total / nights);
}

function money(value: string) {
  const raw = value.trim();
  if (!raw) return 0;
  if (/,\d{3}/.test(raw)) {
    const match = raw.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
    return match ? Math.abs(Math.round(Number(match[0]))) : 0;
  }
  const digits = raw.replace(/[^\d]/g, "");
  return digits ? Number(digits) : 0;
}

function formatVnd(amount: number) {
  return `${Math.round(amount).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")} VND`;
}

function isoDate(year: number, month: number, day: number) {
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function dateOr(value: string, fallback: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback;
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function numberOr(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
