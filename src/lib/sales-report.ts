import { addDaysVN, addMonthsVN, datesUntil, formatDateNumeric, periodWindow, todayVN, type PeriodGrain } from "./datetime";
import { matchesSearchText } from "./search-text";
import {
  bookingDisplayCode,
  bookingPayMethods,
  collectedSplit,
  commissionAmount,
  isOtaDebt,
  isOtaSource,
  isSoldNightStatus,
  nightsBetween,
  parsePaymentMethod,
  refundParts,
  refundReasonLabel,
  salePaid,
} from "./sales";
import type { PaymentMethod } from "./types";

export const PERIOD_GRAINS = ["month", "quarter", "year"] as const;
export type ReportGrain = (typeof PERIOD_GRAINS)[number];

export function isReportGrain(value: string): value is ReportGrain {
  return (PERIOD_GRAINS as readonly string[]).includes(value);
}

export function parseReportDate(raw: string | undefined, today: string) {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (raw && /^\d{4}-\d{2}$/.test(raw)) return `${raw}-01`;
  if (raw && /^\d{4}$/.test(raw)) return `${raw}-01-01`;
  return today;
}

export function parsePeriodQuery(rawGrain?: string, rawDate?: string, today = todayVN()) {
  const grain: PeriodGrain = rawGrain && isReportGrain(rawGrain) ? rawGrain : "month";
  const date = parseReportDate(rawDate, today);
  const window = periodWindow(grain, date);
  return { grain, date, window };
}

type BookingMoney = {
  checkIn: string;
  checkOut: string;
  status: string;
  total: number;
  due: number;
  deposit: number;
  cashPaid?: number | null;
  transferPaid?: number | null;
  companyPaid?: number | null;
  refundCash?: number | null;
  refundTransfer?: number | null;
  refundCompany?: number | null;
  refundedAt?: string | null;
  refundReason?: string | null;
  source?: string | null;
  otaPaymentMode?: string | null;
  otaCommissionPercent?: number | null;
  otaCommissionKind?: string | null;
  otaCommissionValue?: number | null;
  roomTotal?: number | null;
  extrasTotal?: number | null;
  keepRevenueOnCancel?: boolean | null;
};

function commissionBase(row: BookingMoney) {
  const extras = Math.max(0, Math.round(Number(row.extrasTotal) || 0));
  if (row.roomTotal != null && Number.isFinite(Number(row.roomTotal))) {
    const room = Math.max(0, Math.round(Number(row.roomTotal) || 0));
    if (room > 0 || extras > 0) return room;
  }
  return Math.max(0, Math.round(row.total || 0) - extras);
}

/** Hoa hồng quản lý kênh OTA: 5% doanh thu OTA net sau hoa hồng sàn. */
export const OTA_MGMT_COMMISSION_RATE = 0.05;
/** Hoa hồng tổng quản lý (AN): 6% tổng doanh thu booking. */
export const AN_MGMT_COMMISSION_RATE = 0.06;

function feeOf(row: BookingMoney) {
  if (!isOtaSource(row.source)) return 0;
  const kind = row.otaCommissionKind === "amount" ? "amount" : "percent";
  const value = row.otaCommissionValue || (kind === "percent" ? row.otaCommissionPercent || 0 : 0);
  return commissionAmount(commissionBase(row), kind, value);
}

export type BookingRevenuePnl = {
  total: number;
  direct: number;
  ota: number;
  vat: number;
  platformCommission: number;
  otaNet: number;
  otaMgmtCommission: number;
  anMgmtCommission: number;
  hotelNet: number;
};

export function bookingRevenuePnl<T extends BookingMoney>(rows: T[]): BookingRevenuePnl {
  let total = 0;
  let direct = 0;
  let ota = 0;
  let vat = 0;
  let platformCommission = 0;
  for (const row of rows) {
    const amount = Math.max(0, Math.round(row.total || 0));
    total += amount;
    vat += inclusiveVat(amount).vat;
    if (isOtaSource(row.source)) {
      ota += amount;
      platformCommission += feeOf(row);
    } else {
      direct += amount;
    }
  }
  const otaNet = ota - platformCommission;
  const otaMgmtCommission = Math.round(otaNet * OTA_MGMT_COMMISSION_RATE);
  const anMgmtCommission = Math.round(total * AN_MGMT_COMMISSION_RATE);
  const hotelNet = total - vat - platformCommission - otaMgmtCommission - anMgmtCommission;
  return {
    total,
    direct,
    ota,
    vat,
    platformCommission,
    otaNet,
    otaMgmtCommission,
    anMgmtCommission,
    hotelNet,
  };
}

function recognizedBreakdown<T extends BookingMoney>(rows: T[]) {
  const pay = { cash: 0, transfer: 0, company: 0 };
  let otaGross = 0;
  let commission = 0;
  let partnerGross = 0;
  let collectedGross = 0;
  let collectedCommission = 0;
  for (const row of rows) {
    if (isOtaSource(row.source)) {
      const fee = feeOf(row);
      otaGross += row.total;
      commission += fee;
      if (isOtaDebt(row.source, row.otaPaymentMode)) {
        partnerGross += row.total;
      } else {
        collectedGross += row.total;
        collectedCommission += fee;
      }
      continue;
    }
    const paid = salePaid(row);
    pay.cash += paid.cashPaid;
    pay.transfer += paid.transferPaid;
    pay.company += paid.companyPaid;
  }
  return {
    pay,
    ota: {
      gross: otaGross,
      commission,
      net: otaGross - commission,
      partnerNet: partnerGross - (commission - collectedCommission),
      collectedGross,
      collectedCommission,
    },
  };
}

function moneyOf<T extends BookingMoney>(rows: T[]) {
  return rows.reduce(
    (acc, row) => {
      const paid = salePaid(row);
      acc.total += row.total;
      acc.deposit += paid.deposit;
      acc.due += row.due;
      acc.cash += paid.cashPaid;
      acc.transfer += paid.transferPaid;
      acc.company += paid.companyPaid;
      if (isOtaSource(row.source)) acc.ota += row.total;
      return acc;
    },
    { total: 0, deposit: 0, due: 0, cash: 0, transfer: 0, company: 0, ota: 0 },
  );
}

export function isInvoiceRevenueRow(row: { source?: string | null; invoiceRequested?: boolean | number | null }) {
  return isOtaSource(row.source) || Boolean(row.invoiceRequested);
}

export function invoiceRevenueReport<T extends BookingMoney & { invoiceRequested?: boolean | number | null }>(rows: T[]) {
  const included = rows.filter((row) => isInvoiceRevenueRow(row));
  const direct = included.filter((row) => !isOtaSource(row.source));
  const ota = included.filter((row) => isOtaSource(row.source));
  return {
    rows: included,
    direct,
    ota,
    money: moneyOf(included),
    directMoney: moneyOf(direct),
    otaMoney: moneyOf(ota),
  };
}

function countsAsBookingRevenue(row: { status: string; keepRevenueOnCancel?: boolean | null }) {
  if (row.status === "cancelled") return Boolean(row.keepRevenueOnCancel);
  return row.status !== "no_show";
}

/** No-show, or an OTA cancel inside the lead window, keeps revenue. Direct keeps the deposit; OTA books the room charged to the partner. */
function closedStayRevenue<T extends BookingMoney>(row: T): T | null {
  if (isOtaSource(row.source)) {
    const roomTotal = "roomTotal" in row ? Math.max(0, Math.round(Number((row as { roomTotal?: number | null }).roomTotal) || 0)) : 0;
    const total = roomTotal || Math.max(0, Math.round(row.total || 0));
    if (!total) return null;
    return {
      ...row,
      total,
      due: 0,
      otaPaymentMode: "debt",
      cashPaid: 0,
      transferPaid: 0,
      companyPaid: 0,
      deposit: 0,
    };
  }
  const paid = salePaid(row);
  if (!paid.deposit) return null;
  return {
    ...row,
    total: paid.deposit,
    due: 0,
    cashPaid: paid.cashPaid,
    transferPaid: paid.transferPaid,
    companyPaid: paid.companyPaid,
    deposit: paid.deposit,
  };
}

function revenueBooking<T extends BookingMoney>(row: T): T | null {
  if (row.status === "cancelled") return row.keepRevenueOnCancel ? closedStayRevenue(row) : null;
  if (row.status === "no_show") return closedStayRevenue(row);
  return row;
}

export const CASH_FLOW_KIND_LABEL = {
  direct: "Trực tiếp",
  ota_debt: "OTA công nợ",
  ota_hotel: "OTA thu tại KS",
} as const;

export type CashFlowKind = keyof typeof CASH_FLOW_KIND_LABEL;

export type CashFlowLine = {
  kind: CashFlowKind;
  recognized: boolean;
  gross: number;
  vat: number;
  net: number;
  cash: number;
  transfer: number;
  company: number;
  receivable: number;
  payable: number;
  withheld: number;
  guestDue: number;
  refund?: boolean;
};

export type CashFlowTotals = Omit<CashFlowLine, "kind" | "recognized" | "refund"> & {
  count: number;
  recognizedCount: number;
  refundCount: number;
};

export function inclusiveVat(total: number) {
  const gross = Math.max(0, Math.round(total || 0));
  const vat = Math.round((gross * 8) / 108);
  return { gross, vat, net: gross - vat };
}

function emptyCashTotals(): CashFlowTotals {
  return {
    gross: 0,
    vat: 0,
    net: 0,
    cash: 0,
    transfer: 0,
    company: 0,
    receivable: 0,
    payable: 0,
    withheld: 0,
    guestDue: 0,
    count: 0,
    recognizedCount: 0,
    refundCount: 0,
  };
}

export function cashFlowOf<T extends BookingMoney>(row: T, today = todayVN()): CashFlowLine {
  const { gross, vat, net } = inclusiveVat(row.total);
  const paid = salePaid(row);
  const fee = feeOf(row);
  const ota = isOtaSource(row.source);
  const debt = isOtaDebt(row.source, row.otaPaymentMode);
  const kind: CashFlowKind = !ota ? "direct" : debt ? "ota_debt" : "ota_hotel";
  const recognized = row.checkIn <= today;
  if (kind === "ota_debt") {
    return {
      kind,
      recognized,
      gross,
      vat,
      net,
      cash: 0,
      transfer: 0,
      company: 0,
      receivable: gross - fee,
      payable: 0,
      withheld: fee,
      guestDue: 0,
    };
  }
  const guestDue = Math.max(0, Math.round(row.due || 0));
  return {
    kind,
    recognized,
    gross,
    vat,
    net,
    cash: paid.cashPaid,
    transfer: paid.transferPaid,
    company: paid.companyPaid,
    receivable: 0,
    payable: kind === "ota_hotel" ? fee : 0,
    withheld: 0,
    guestDue,
  };
}

function moneyOut(value?: number | null) {
  const amount = Math.max(0, Math.round(value || 0));
  return amount ? -amount : 0;
}

function refundFlowOf<T extends BookingMoney>(row: T): CashFlowLine | null {
  const cash = moneyOut(row.refundCash);
  const transfer = moneyOut(row.refundTransfer);
  const company = moneyOut(row.refundCompany);
  if (!cash && !transfer && !company) return null;
  const date = String(row.refundedAt || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return {
    kind: "direct",
    recognized: true,
    refund: true,
    gross: 0,
    vat: 0,
    net: 0,
    cash,
    transfer,
    company,
    receivable: 0,
    payable: 0,
    withheld: 0,
    guestDue: 0,
  };
}

export function cashFlowReport<T extends BookingMoney>(bookings: T[], from: string, to: string, today = todayVN()) {
  const stays = bookings.flatMap((row) => {
    const booking = revenueBooking(row);
    if (!booking || booking.checkIn < from || booking.checkIn >= to) return [];
    return [{ booking, flow: cashFlowOf(booking, today) }];
  });
  const refunds = bookings.flatMap((booking) => {
    const flow = refundFlowOf(booking);
    const date = String(booking.refundedAt || "").slice(0, 10);
    if (!flow || date < from || date >= to) return [];
    return [{ booking, flow }];
  });
  const rows = [...stays, ...refunds];
  return { rows, totals: cashTotalsOf(rows) };
}

function cashTotalsOf(rows: { flow: CashFlowLine }[]) {
  return rows.reduce((acc, { flow }) => {
    acc.gross += flow.gross;
    acc.vat += flow.vat;
    acc.net += flow.net;
    acc.cash += flow.cash;
    acc.transfer += flow.transfer;
    acc.company += flow.company;
    acc.receivable += flow.receivable;
    acc.payable += flow.payable;
    acc.withheld += flow.withheld;
    acc.guestDue += flow.guestDue;
    if (flow.refund) acc.refundCount += 1;
    else acc.count += 1;
    if (!flow.refund && flow.recognized) acc.recognizedCount += 1;
    return acc;
  }, emptyCashTotals());
}

export function parseIsoDate(raw?: string | null) {
  const value = String(raw || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

export function filterCashFlowReport<T extends BookingMoney & { id?: string; guestName?: string; pmsCode?: string | null }>(
  report: { rows: { booking: T; flow: CashFlowLine }[] },
  input: { q?: string | null; arrive?: string | null; depart?: string | null } = {},
) {
  const q = String(input.q || "").trim();
  const arrive = parseIsoDate(input.arrive);
  const depart = parseIsoDate(input.depart);
  const rows = report.rows.filter(({ booking }) => {
    if (arrive && booking.checkIn !== arrive) return false;
    if (depart && booking.checkOut !== depart) return false;
    if (!q) return true;
    const code = bookingDisplayCode({ id: booking.id || "", pmsCode: booking.pmsCode });
    return matchesSearchText([booking.guestName, code, booking.id].filter(Boolean).join(" "), q);
  });
  return { rows, totals: cashTotalsOf(rows) };
}

export const ACTUAL_CASH_KIND_LABEL = {
  deposit: "Đặt cọc",
  checkin: "Thu đủ",
  payment: "Thu thêm",
  ota: "Nhận OTA",
  extra: "Phụ thu",
  refund: "Hoàn cọc",
} as const;

export type ActualCashKind = keyof typeof ACTUAL_CASH_KIND_LABEL;

export type ActualCashTx = {
  id: string;
  bookingId: string;
  bookingCode: string;
  guestName: string;
  roomLabel: string;
  checkIn: string;
  checkOut: string;
  amount: number;
  kind: ActualCashKind;
  typeLabel: string;
  method: PaymentMethod;
};

export type ActualCashGroup = {
  bookingId: string;
  bookingCode: string;
  guestName: string;
  roomLabel: string;
  checkIn: string;
  checkOut: string;
  amount: number;
  cash: number;
  transfer: number;
  company: number;
  rows: ActualCashTx[];
};

export type ActualCashTotals = {
  count: number;
  bookingCount: number;
  amount: number;
  inflow: number;
  refund: number;
  cash: number;
  transfer: number;
  company: number;
};

type ActualCashBooking = BookingMoney & {
  id?: string;
  guestName?: string;
  pmsCode?: string | null;
  roomLabel?: string;
  checkinPaid?: number | null;
  checkinMethod?: string | null;
  extras?: { id?: string; name?: string | null; amount?: number | null }[];
  transactions?: {
    id: string;
    kind: string;
    amount: number;
    method: string;
    paidOn?: string | null;
    paidAt?: string | null;
    note?: string | null;
  }[];
};

const KIND_ORDER: Record<ActualCashKind, number> = { deposit: 0, checkin: 1, payment: 2, ota: 3, extra: 4, refund: 5 };

function methodAmount(method: PaymentMethod, amount: number) {
  return {
    cash: method === "cash" ? amount : 0,
    transfer: method === "personal" ? amount : 0,
    company: method === "company" ? amount : 0,
  };
}

function addMethod(acc: { cash: number; transfer: number; company: number }, method: PaymentMethod, amount: number) {
  const part = methodAmount(method, amount);
  acc.cash += part.cash;
  acc.transfer += part.transfer;
  acc.company += part.company;
}

function emptyActualTotals(): ActualCashTotals {
  return { count: 0, bookingCount: 0, amount: 0, inflow: 0, refund: 0, cash: 0, transfer: 0, company: 0 };
}

function bookingMeta<T extends ActualCashBooking>(booking: T) {
  const id = booking.id || `${booking.guestName || "booking"}-${booking.checkIn}`;
  return {
    bookingId: id,
    bookingCode: bookingDisplayCode({ id, pmsCode: booking.pmsCode }),
    guestName: booking.guestName || "—",
    roomLabel: booking.roomLabel?.trim() || "—",
    checkIn: booking.checkIn,
    checkOut: booking.checkOut,
  };
}

function pushTx(
  rows: ActualCashTx[],
  booking: ReturnType<typeof bookingMeta>,
  input: { id: string; amount: number; kind: ActualCashKind; typeLabel?: string; method: PaymentMethod },
) {
  if (!input.amount) return;
  rows.push({
    ...booking,
    id: input.id,
    amount: input.amount,
    kind: input.kind,
    typeLabel: input.typeLabel || ACTUAL_CASH_KIND_LABEL[input.kind],
    method: input.method,
  });
}

function collectedTxs<T extends ActualCashBooking>(booking: T) {
  const meta = bookingMeta(booking);
  const paid = salePaid(booking);
  const split = collectedSplit(paid.deposit, booking.checkinPaid);
  const methods = bookingPayMethods(booking);
  let holdLeft = split.hold;
  let checkinLeft = split.checkin;
  const extras = [...(booking.extras || [])].map((extra, index) => ({
    id: extra.id || `extra-${index + 1}`,
    name: extra.name?.trim() || ACTUAL_CASH_KIND_LABEL.extra,
    amount: Math.max(0, Math.round(extra.amount || 0)),
  }));
  const rows: ActualCashTx[] = [];
  for (const extra of extras) {
    if (!extra.amount) continue;
    const fromCheckin = Math.min(extra.amount, checkinLeft);
    if (fromCheckin) {
      pushTx(rows, meta, {
        id: `${meta.bookingId}-extra-${extra.id}-checkin`,
        amount: fromCheckin,
        kind: "extra",
        typeLabel: extra.name,
        method: methods.checkin,
      });
      checkinLeft -= fromCheckin;
    }
    const fromHold = Math.min(extra.amount - fromCheckin, holdLeft);
    if (fromHold) {
      pushTx(rows, meta, {
        id: `${meta.bookingId}-extra-${extra.id}-deposit`,
        amount: fromHold,
        kind: "extra",
        typeLabel: extra.name,
        method: methods.deposit,
      });
      holdLeft -= fromHold;
    }
  }
  pushTx(rows, meta, { id: `${meta.bookingId}-deposit`, amount: holdLeft, kind: "deposit", method: methods.deposit });
  pushTx(rows, meta, { id: `${meta.bookingId}-checkin`, amount: checkinLeft, kind: "checkin", method: methods.checkin });
  return rows;
}

function refundTxs<T extends ActualCashBooking>(booking: T) {
  const meta = bookingMeta(booking);
  return refundParts(booking).map((part) => ({
    ...meta,
    id: `${meta.bookingId}-refund-${part.method}`,
    amount: -Math.abs(part.amount),
    kind: "refund" as const,
    typeLabel: refundReasonLabel(booking.refundReason),
    method: part.method,
  }));
}

function compareActualTx(a: ActualCashTx, b: ActualCashTx) {
  return (
    a.checkIn.localeCompare(b.checkIn) ||
    a.bookingCode.localeCompare(b.bookingCode) ||
    a.guestName.localeCompare(b.guestName) ||
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
    a.typeLabel.localeCompare(b.typeLabel) ||
    a.id.localeCompare(b.id)
  );
}

function summarizeActualCash(rows: ActualCashTx[]) {
  const groupMap = new Map<string, ActualCashGroup>();
  const totals = emptyActualTotals();
  for (const row of rows) {
    totals.count += 1;
    totals.amount += row.amount;
    if (row.amount >= 0) totals.inflow += row.amount;
    else totals.refund += row.amount;
    addMethod(totals, row.method, row.amount);
    const current = groupMap.get(row.bookingId) || {
      bookingId: row.bookingId,
      bookingCode: row.bookingCode,
      guestName: row.guestName,
      roomLabel: row.roomLabel,
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      amount: 0,
      cash: 0,
      transfer: 0,
      company: 0,
      rows: [],
    };
    current.amount += row.amount;
    addMethod(current, row.method, row.amount);
    current.rows.push(row);
    groupMap.set(row.bookingId, current);
  }
  const groups = [...groupMap.values()].sort(
    (a, b) => a.checkIn.localeCompare(b.checkIn) || a.bookingCode.localeCompare(b.bookingCode) || a.guestName.localeCompare(b.guestName),
  );
  totals.bookingCount = groups.length;
  return { rows, groups, totals };
}

function ledgerTxs<T extends ActualCashBooking>(booking: T, from: string, to: string) {
  const meta = bookingMeta(booking);
  const rows: ActualCashTx[] = [];
  for (const tx of booking.transactions || []) {
    const on = String(tx.paidOn || "").slice(0, 10);
    if (!on || on < from || on >= to) continue;
    const kind = (tx.kind in ACTUAL_CASH_KIND_LABEL ? tx.kind : tx.kind === "refund" ? "refund" : "payment") as ActualCashKind;
    pushTx(rows, meta, {
      id: tx.id,
      amount: kind === "refund" ? -Math.abs(tx.amount) : Math.abs(tx.amount),
      kind,
      typeLabel: tx.note?.trim() || ACTUAL_CASH_KIND_LABEL[kind],
      method: parsePaymentMethod(tx.method),
    });
  }
  return rows;
}

export function actualCashFlowReport<T extends ActualCashBooking>(bookings: T[], from: string, to: string) {
  const rows = bookings
    .flatMap((booking) => {
      if (booking.transactions) return ledgerTxs(booking, from, to);
      const stay = countsAsBookingRevenue(booking) && booking.checkIn >= from && booking.checkIn < to;
      const refundDate = String(booking.refundedAt || "").slice(0, 10);
      const refunded = /^\d{4}-\d{2}-\d{2}$/.test(refundDate) && refundDate >= from && refundDate < to;
      return [...(stay ? collectedTxs(booking) : []), ...(refunded ? refundTxs(booking) : [])];
    })
    .sort(compareActualTx);
  return summarizeActualCash(rows);
}

function actualSearchText(row: ActualCashTx) {
  return [row.bookingCode, row.bookingId, row.guestName, row.roomLabel].filter(Boolean).join(" ");
}

export function filterActualCashFlow(
  report: { rows: ActualCashTx[] },
  input: { q?: string | null; arrive?: string | null; depart?: string | null } = {},
) {
  const q = String(input.q || "").trim();
  const arrive = parseIsoDate(input.arrive);
  const depart = parseIsoDate(input.depart);
  const rows = report.rows.filter((row) => {
    if (arrive && row.checkIn !== arrive) return false;
    if (depart && row.checkOut !== depart) return false;
    return !q || matchesSearchText(actualSearchText(row), q);
  });
  return summarizeActualCash(rows);
}

export function roomRevenueReport<T extends BookingMoney>(bookings: T[], from: string, to: string, today = todayVN()) {
  const booked = bookings.flatMap((row) => {
    const booking = revenueBooking(row);
    if (!booking || booking.checkIn < from || booking.checkIn >= to) return [];
    return [booking];
  });
  const recognized = booked.filter((row) => row.checkIn <= today);
  return {
    booked,
    recognized,
    booking: moneyOf(booked),
    recognizedMoney: moneyOf(recognized),
    recognizedSplit: recognizedBreakdown(recognized),
    pnl: bookingRevenuePnl(booked),
    recognizedPnl: bookingRevenuePnl(recognized),
  };
}

export function revenueTrend<T extends BookingMoney>(
  bookings: T[],
  from: string,
  to: string,
  grain: ReportGrain,
  today = todayVN(),
) {
  const buckets =
    grain === "month"
      ? datesUntil(from, to).map((date) => ({
          key: date,
          from: date,
          to: addDaysVN(date, 1),
          label: String(Number(date.slice(8, 10))),
        }))
      : Array.from({ length: grain === "quarter" ? 3 : 12 }, (_, index) => {
          const date = addMonthsVN(from, index);
          return {
            key: date.slice(0, 7),
            from: date,
            to: addMonthsVN(date, 1),
            label: `T${Number(date.slice(5, 7))}`,
          };
        });
  const live = bookings.flatMap((row) => {
    const booking = revenueBooking(row);
    return booking ? [booking] : [];
  });

  return buckets.map((bucket) => {
    const rows = live.filter((row) => row.checkIn >= bucket.from && row.checkIn < bucket.to);
    const recognized = rows.filter((row) => row.checkIn <= today);
    return {
      key: bucket.key,
      label: bucket.label,
      booked: rows.reduce((sum, row) => sum + row.total, 0),
      recognized: recognized.reduce((sum, row) => sum + row.total, 0),
    };
  });
}

export function soldNightsInSpan(bars: { status: string; nightStart: number; nightEnd: number }[], dayCount: number) {
  let sold = 0;
  for (let index = 0; index < dayCount; index += 1) {
    if (bars.some((bar) => isSoldNightStatus(bar.status) && bar.nightStart <= index && index < bar.nightEnd)) sold += 1;
  }
  return sold;
}

export function roomPerformanceSummary(input: { soldNights: number; vacantNights: number; revenue: number }) {
  const availableNights = Math.max(0, input.soldNights + input.vacantNights);
  return {
    availableNights,
    occupancy: availableNights > 0 ? input.soldNights / availableNights : 0,
    adr: input.soldNights > 0 ? Math.round(input.revenue / input.soldNights) : 0,
    revPar: availableNights > 0 ? Math.round(input.revenue / availableNights) : 0,
  };
}

type GuestRow = BookingMoney & {
  adults: number;
  children: number;
  nights: number;
  roomCount: number;
  source: string;
};

export function ownerGuestReport<T extends GuestRow>(bookings: T[], from: string, to: string) {
  const live = bookings.filter((row) => row.status !== "cancelled" && row.status !== "no_show");
  const guests = live.filter((row) => row.checkIn >= from && row.checkIn < to);
  const staying = live.filter((row) => row.checkIn < to && row.checkOut > from);
  const adults = guests.reduce((sum, row) => sum + row.adults, 0);
  const children = guests.reduce((sum, row) => sum + row.children, 0);
  const roomNights = guests.reduce((sum, row) => sum + row.nights * (row.roomCount || 1), 0);
  const bySource = new Map<string, number>();
  for (const row of guests) {
    bySource.set(row.source, (bySource.get(row.source) || 0) + 1);
  }
  return {
    guests,
    staying,
    adults,
    children,
    people: adults + children,
    roomNights,
    bookings: guests.length,
    bySource: [...bySource.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

const MAX_OTA_RANGE_DAYS = 366;

function inclusiveDays(from: string, toInclusive: string) {
  const start = Date.parse(`${from}T12:00:00+07:00`);
  const end = Date.parse(`${toInclusive}T12:00:00+07:00`);
  return Math.round((end - start) / 86_400_000) + 1;
}

export type OtaReportQuery = {
  mode: "period" | "range";
  grain: ReportGrain;
  date: string;
  from: string;
  to: string;
  toInclusive: string;
  source: string;
  error: string;
};

export function parseOtaReportQuery(
  input: { grain?: string | null; date?: string | null; from?: string | null; to?: string | null; source?: string | null },
  today = todayVN(),
): OtaReportQuery {
  const period = parsePeriodQuery(input.grain || undefined, input.date || undefined, today);
  const source = input.source && isOtaSource(input.source) ? input.source : "";
  const periodQuery = (): OtaReportQuery => ({
    mode: "period",
    grain: period.grain,
    date: period.date,
    from: period.window.from,
    to: period.window.to,
    toInclusive: addDaysVN(period.window.to, -1),
    source,
    error: "",
  });
  const from = parseIsoDate(input.from);
  const toInclusive = parseIsoDate(input.to);
  if (!from && !toInclusive) return periodQuery();
  if (!from || !toInclusive) return { ...periodQuery(), error: "Chọn đủ ngày bắt đầu và ngày kết thúc" };
  if (from > toInclusive) return { ...periodQuery(), error: "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc" };
  if (inclusiveDays(from, toInclusive) > MAX_OTA_RANGE_DAYS) return { ...periodQuery(), error: "Kỳ đối chiếu tối đa 366 ngày" };
  return {
    mode: "range",
    grain: period.grain,
    date: period.date,
    from,
    to: addDaysVN(toInclusive, 1),
    toInclusive,
    source,
    error: "",
  };
}

type OtaBooking = BookingMoney & {
  id?: string;
  guestName?: string;
  pmsCode?: string | null;
  roomLabel?: string;
  nights?: number;
  source: string;
};

export type OtaRevenueLine = {
  id: string;
  guestName: string;
  code: string;
  source: string;
  roomLabel: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  status: string;
  gross: number;
  commission: number;
  net: number;
  receivable: number;
  guestDue: number;
  kind: CashFlowKind;
};

export function otaRevenueReport<T extends OtaBooking>(bookings: T[], from: string, to: string, source = "") {
  const matched = bookings.filter((row) => isOtaSource(row.source) && (!source || row.source === source));
  const report = roomRevenueReport(matched, from, to);
  const lines = report.booked
    .map((row) => {
      const flow = cashFlowOf(row);
      const id = row.id || `${row.guestName || "booking"}-${row.checkIn}`;
      const commission = flow.withheld + flow.payable;
      return {
        id,
        guestName: row.guestName || "—",
        code: bookingDisplayCode({ id, pmsCode: row.pmsCode }),
        source: row.source,
        roomLabel: row.roomLabel?.trim() || "—",
        checkIn: row.checkIn,
        checkOut: row.checkOut,
        nights: row.nights || Math.max(0, nightsBetween(row.checkIn, row.checkOut)),
        status: row.status,
        gross: flow.gross,
        commission,
        net: Math.max(0, flow.gross - commission),
        receivable: flow.receivable,
        guestDue: flow.guestDue,
        kind: flow.kind,
      };
    })
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn) || a.guestName.localeCompare(b.guestName) || a.code.localeCompare(b.code));
  const bySource = new Map<string, { count: number; gross: number }>();
  for (const line of lines) {
    const current = bySource.get(line.source) || { count: 0, gross: 0 };
    current.count += 1;
    current.gross += line.gross;
    bySource.set(line.source, current);
  }
  return {
    lines,
    pnl: report.pnl,
    recognizedCount: report.recognized.length,
    bySource: [...bySource.entries()].sort((a, b) => b[1].gross - a[1].gross || a[0].localeCompare(b[0])),
  };
}

export function formatOtaRangeLabel(query: Pick<OtaReportQuery, "mode" | "grain" | "from" | "toInclusive">) {
  if (query.mode === "range") return `${formatDateNumeric(query.from)} → ${formatDateNumeric(query.toInclusive)}`;
  return "";
}
