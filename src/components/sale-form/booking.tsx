"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { PendingSubmit } from "@/components/pending-submit";
import { Field, MoneyMethodField } from "@/components/ui";
import { SALE_SOURCE_GROUPS, SALE_SOURCE_LABEL } from "@/lib/constants";
import { formatDateNumeric } from "@/lib/datetime";
import { bookingDue, bookingPayMethods, bookingQuote, catalogRate, collectedSplit, commissionAmount as commissionOf, formatVnd, isOtaDebt, isOtaSource, nightsBetween, otaDebtByDefault, parseMoney, parseDiscountValue, rangesOverlap, rateForRoomMove, ratesFromBookingTotal, roomAdultCap, roomMoveKind } from "@/lib/sales";
import { extraAmount } from "@/lib/extras";
import type { PaymentMethod } from "@/lib/types";
import { OtaCommissionFields, type CommissionKind } from "./commission";
import { BookingRoomLines } from "./booking-lines";
import { BookingQuote } from "./booking-quote";
import { BookingSaveDialog } from "./save-confirm";
import { parseDiscountState, type DiscountState, type StayDates } from "./shared";

export function BookingForm({
  action,
  lines,
  rooms,
  types,
  busy = [],
  extras = [],
  defaults,
  requiresApproval = false,
  approvalNote = "Booking chỉ đổi sau khi quản lý duyệt.",
  directRoom = false,
  directPrice = false,
  lockMoney = false,
  canEditPrice = false,
}: {
  action: (formData: FormData) => void | Promise<void>;
  lines: {
    saleId: string;
    roomId: string;
    number: string;
    type: string;
    rate: number;
    checkIn: string;
    checkOut: string;
    breakfast?: boolean;
    adults?: number;
    children?: number;
    discountKind?: string;
    discountValue?: number;
    status?: string;
  }[];
  rooms: { id: string; number: string; type: string; opsStatus?: string }[];
  types: { name: string; sortOrder: number; baseRate: number; weekendRate: number; adults?: number }[];
  busy?: { roomId: string; checkIn: string; checkOut: string }[];
  extras?: { name: string; qty: number; unitPrice: number; unit: string }[];
  requiresApproval?: boolean;
  approvalNote?: string;
  directRoom?: boolean;
  directPrice?: boolean;
  lockMoney?: boolean;
  canEditPrice?: boolean;
  defaults: {
    bookingId: string;
    guestName?: string;
    guestPhone?: string;
    source?: string;
    otaPaymentMode?: string;
    otaCommissionPercent?: number;
    otaCommissionKind?: string;
    otaCommissionValue?: number;
    invoiceRequested?: boolean;
    adults?: number;
    children?: number;
    breakfastAdults?: number;
    breakfastChildren?: number;
    cars?: number;
    bikes?: number;
    deposit?: number;
    checkinPaid?: number;
    checkinMethod?: string;
    cashPaid?: number;
    transferPaid?: number;
    companyPaid?: number;
    notes?: string;
    roomTotal?: number;
  };
}) {
  const [removed, setRemoved] = useState<string[]>([]);
  const kept = lines.filter((line) => !removed.includes(line.saleId));
  const [picks, setPicks] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((line) => [line.saleId, line.roomId])),
  );
  const [dates, setDates] = useState<Record<string, StayDates>>(() =>
    Object.fromEntries(lines.map((line) => [line.saleId, { checkIn: line.checkIn, checkOut: line.checkOut }])),
  );
  const [breakfast, setBreakfast] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(lines.map((line) => [line.saleId, line.breakfast !== false])),
  );
  const [roomAdults, setRoomAdults] = useState<Record<string, string>>({});
  const [roomChildren, setRoomChildren] = useState<Record<string, string>>({});
  const [breakfastAdults, setBreakfastAdults] = useState(
    String(defaults.breakfastAdults ?? defaults.adults ?? 1),
  );
  const [breakfastChildren, setBreakfastChildren] = useState(
    String(defaults.breakfastChildren ?? defaults.children ?? 0),
  );
  const [breakfastPaxTouched, setBreakfastPaxTouched] = useState(false);
  const [discounts, setDiscounts] = useState<Record<string, DiscountState>>(() =>
    Object.fromEntries(lines.map((line) => [line.saleId, parseDiscountState(line.discountKind, line.discountValue)])),
  );
  const [source, setSource] = useState(defaults.source || "walk_in");
  const [otaPaymentMode, setOtaPaymentMode] = useState<"debt" | "hotel">(
    defaults.otaPaymentMode === "hotel" ? "hotel" : "debt",
  );
  const [rates, setRates] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((line) => [line.saleId, line.rate ? String(line.rate) : ""])),
  );
  const [otaTotal, setOtaTotal] = useState(() => {
    if (isOtaSource(defaults.source || "") && defaults.roomTotal) return String(defaults.roomTotal);
    const quote = bookingQuote(
      lines.map((line) => ({
        rate: line.rate,
        checkIn: line.checkIn,
        checkOut: line.checkOut,
        breakfast: line.breakfast,
        discountKind: line.discountKind,
        discountValue: line.discountValue,
      })),
    );
    return quote.total ? String(quote.total) : "";
  });
  const [commissionKind, setCommissionKind] = useState<CommissionKind>(defaults.otaCommissionKind === "amount" ? "amount" : "percent");
  const [commission, setCommission] = useState(() => {
    const value = defaults.otaCommissionValue || (defaults.otaCommissionKind === "amount" ? 0 : defaults.otaCommissionPercent || 0);
    return value ? String(value) : "";
  });
  const initialPaid = collectedSplit(defaults.deposit || 0, defaults.checkinPaid);
  const storedMethods = bookingPayMethods({ ...defaults, checkinPaid: initialPaid.checkin });
  const [deposit, setDeposit] = useState(initialPaid.hold ? String(initialPaid.hold) : "");
  const [checkinPaid, setCheckinPaid] = useState(initialPaid.checkin ? String(initialPaid.checkin) : "");
  const [payMethod, setPayMethod] = useState<PaymentMethod>(storedMethods.deposit);
  const [checkinPayMethod, setCheckinPayMethod] = useState<PaymentMethod>(storedMethods.checkin);
  const ota = isOtaSource(source);
  const otaDebt = isOtaDebt(source, otaPaymentMode);
  const commissionValue = commissionKind === "percent"
    ? Math.min(100, Math.max(0, Math.round(Number(commission) || 0)))
    : parseMoney(commission);
  const switchedToOtaDebt = otaDebt && !isOtaDebt(defaults.source, defaults.otaPaymentMode);
  const formRef = useRef<HTMLFormElement>(null);
  const skipConfirm = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const [previewGuest, setPreviewGuest] = useState({ name: "", phone: "" });

  function stayOf(saleId: string, fallback: StayDates) {
    return dates[saleId] || fallback;
  }

  function optionsFor(line: (typeof lines)[number]) {
    const stay = stayOf(line.saleId, { checkIn: line.checkIn, checkOut: line.checkOut });
    return rooms
      .filter((room) => {
        if (room.id !== line.roomId && room.opsStatus === "ooo") return false;
        if (
          room.id !== line.roomId &&
          busy.some((row) => row.roomId === room.id && rangesOverlap(stay.checkIn, stay.checkOut, row.checkIn, row.checkOut))
        ) {
          return false;
        }
        return Boolean(roomMoveKind(line.type, room.type, types));
      })
      .sort((a, b) => {
        const rank = { same: 0, upgrade: 1, downgrade: 2 };
        const kindA = roomMoveKind(line.type, a.type, types);
        const kindB = roomMoveKind(line.type, b.type, types);
        if (kindA !== kindB) return (kindA ? rank[kindA] : 9) - (kindB ? rank[kindB] : 9);
        return a.number.localeCompare(b.number);
      });
  }

  function removeLine(saleId: string) {
    if (kept.length <= 1) return;
    setRemoved((prev) => (prev.includes(saleId) ? prev : [...prev, saleId]));
    setPicks((prev) => {
      const next = { ...prev };
      delete next[saleId];
      return next;
    });
  }

  const otaRateList = canEditPrice && ota
    ? ratesFromBookingTotal(
        parseMoney(otaTotal),
        kept.map((line) => {
          const stay = stayOf(line.saleId, { checkIn: line.checkIn, checkOut: line.checkOut });
          return Math.max(0, nightsBetween(stay.checkIn, stay.checkOut));
        }),
      )
    : [];
  const quoteInputs = kept.map((line, index) => {
    const roomId = picks[line.saleId] || line.roomId;
    const room = rooms.find((item) => item.id === roomId);
    const stay = stayOf(line.saleId, { checkIn: line.checkIn, checkOut: line.checkOut });
    const kind = roomMoveKind(line.type, room?.type || line.type, types);
    const rate = canEditPrice && ota
      ? otaRateList[index] || 0
      : canEditPrice
        ? parseMoney(rates[line.saleId])
        : rateForRoomMove(kind, catalogRate(types.find((type) => type.name === room?.type), stay.checkIn), line.rate, ota);
    return {
      line,
      room,
      kind,
      rate,
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      breakfast: breakfast[line.saleId] !== false,
      discountKind: canEditPrice && ota ? "none" : discounts[line.saleId]?.kind || "none",
      discountValue: canEditPrice && ota ? 0 : parseDiscountValue(discounts[line.saleId]?.kind, discounts[line.saleId]?.value),
    };
  });
  const booked = bookingQuote(
    quoteInputs.map((row) => ({
      rate: row.rate,
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      breakfast: row.breakfast,
      discountKind: row.discountKind,
      discountValue: row.discountValue,
    })),
  );
  const quotes = quoteInputs.map((row, index) => ({
    ...row,
    quote: booked.lines[index],
    rateKept: row.kind !== "same" && row.kind != null && row.rate === row.line.rate,
  }));
  const extraRows = extras.map((row) => ({ ...row, amount: extraAmount(row, booked.nights) }));
  const extrasTotal = extraRows.reduce((sum, row) => sum + row.amount, 0);
  const roomBill = ota ? parseMoney(otaTotal) : booked.total;
  const bookingTotal = roomBill + extrasTotal;
  const commissionAmount = ota ? commissionOf(roomBill, commissionKind, commissionValue) : 0;
  const otaPayable = Math.max(0, roomBill - commissionAmount);
  const commissionLabel = commissionKind === "amount" ? "Hoa hồng" : `Hoa hồng ${commissionValue}%`;
  const savedCommissionKind = defaults.otaCommissionKind === "amount" ? "amount" : "percent";
  const savedCommissionValue = defaults.otaCommissionValue || (savedCommissionKind === "percent" ? defaults.otaCommissionPercent || 0 : 0);
  const holdAmount = switchedToOtaDebt ? 0 : parseMoney(deposit);
  const checkinAmount = switchedToOtaDebt ? 0 : parseMoney(checkinPaid);
  const depositAmount = holdAmount + checkinAmount;
  const due = bookingDue(bookingTotal, depositAmount);
  const roomChanged = kept.some((line) => (picks[line.saleId] || line.roomId) !== line.roomId);
  const stayChanged = kept.some((line) => {
    const stay = stayOf(line.saleId, { checkIn: line.checkIn, checkOut: line.checkOut });
    const discount = discounts[line.saleId] || { kind: "none", value: "" };
    return (
      stay.checkIn !== line.checkIn ||
      stay.checkOut !== line.checkOut ||
      (breakfast[line.saleId] !== false) !== (line.breakfast !== false) ||
      discount.kind !== (line.discountKind || "none") ||
      parseDiscountValue(discount.kind, discount.value) !== (line.discountValue || 0)
    );
  });
  const priceChanged =
    commissionKind !== savedCommissionKind ||
    commissionValue !== savedCommissionValue ||
    (canEditPrice && ota && parseMoney(otaTotal) !== Math.round(defaults.roomTotal || 0)) ||
    (canEditPrice && !ota && kept.some((line) => parseMoney(rates[line.saleId]) !== (line.rate || 0)));
  const hasApprovalChange =
    removed.length > 0 ||
    source !== (defaults.source || "walk_in") ||
    otaPaymentMode !== (defaults.otaPaymentMode === "hotel" ? "hotel" : "debt") ||
    holdAmount !== initialPaid.hold ||
    checkinAmount !== initialPaid.checkin ||
    (holdAmount > 0 && payMethod !== storedMethods.deposit) ||
    (checkinAmount > 0 && checkinPayMethod !== storedMethods.checkin) ||
    stayChanged ||
    (roomChanged && !directRoom) ||
    (priceChanged && !directPrice);
  function capFor(roomId: string, fallbackType: string) {
    const room = rooms.find((item) => item.id === roomId);
    const typeName = room?.type || fallbackType;
    return roomAdultCap(typeName, types.find((type) => type.name === typeName)?.adults);
  }
  function adultsOf(line: (typeof lines)[number]) {
    const cap = capFor(picks[line.saleId] || line.roomId, line.type);
    const raw = roomAdults[line.saleId];
    const current = raw == null ? line.adults ?? cap : Number(raw);
    return Math.min(cap, Math.max(1, Math.round(Number(current) || 1)));
  }
  function childrenOf(line: (typeof lines)[number]) {
    const raw = roomChildren[line.saleId];
    return Math.max(0, Math.round(Number(raw == null ? line.children || 0 : raw) || 0));
  }
  const stayAdults = kept.reduce((sum, line) => sum + adultsOf(line), 0);
  const stayChildren = kept.reduce((sum, line) => sum + childrenOf(line), 0);
  const anyBreakfast = kept.some((line) => breakfast[line.saleId] !== false);
  useEffect(() => {
    if (!anyBreakfast) {
      setBreakfastAdults("0");
      setBreakfastChildren("0");
      return;
    }
    if (!breakfastPaxTouched) {
      setBreakfastAdults((prev) => {
        const current = Number(prev);
        if (!Number.isFinite(current)) return String(stayAdults);
        return String(Math.min(stayAdults, Math.max(0, current)));
      });
      setBreakfastChildren((prev) => {
        const current = Number(prev);
        if (!Number.isFinite(current)) return String(stayChildren);
        return String(Math.min(stayChildren, Math.max(0, current)));
      });
      return;
    }
    setBreakfastAdults((prev) => String(Math.min(stayAdults, Math.max(0, Number(prev) || 0))));
    setBreakfastChildren((prev) => String(Math.min(stayChildren, Math.max(0, Number(prev) || 0))));
  }, [anyBreakfast, stayAdults, stayChildren, breakfastPaxTouched]);

  const confirmLabel = requiresApproval && hasApprovalChange ? "Gửi phê duyệt" : "Lưu booking";

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    if (skipConfirm.current) {
      skipConfirm.current = false;
      return;
    }
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setPreviewGuest({ name: String(data.get("guestName") || ""), phone: String(data.get("guestPhone") || "") });
    setConfirming(true);
  }

  function confirmSave() {
    const form = formRef.current;
    if (!form || !form.reportValidity()) return;
    skipConfirm.current = true;
    setConfirming(false);
    form.requestSubmit();
  }

  const confirmLines = [
    ...quotes.map((row) => {
      const room = row.room;
      const number = room?.number || row.line.number;
      const type = room?.type || row.line.type;
      return {
        id: row.line.saleId,
        title: `${type} · P.${number}`,
        detail: `${formatDateNumeric(row.checkIn)} → ${formatDateNumeric(row.checkOut)} · ${nightsBetween(row.checkIn, row.checkOut)} đêm`,
      };
    }),
    ...removed.map((saleId) => {
      const line = lines.find((row) => row.saleId === saleId);
      return {
        id: `remove-${saleId}`,
        title: `Xóa ${line?.type || "phòng"} · P.${line?.number || "—"}`,
        detail: "Phòng này sẽ bị xóa khỏi booking",
      };
    }),
  ];
  const confirmMoney = ota
    ? [
        { label: "Tổng bill", value: formatVnd(roomBill) },
        ...(extrasTotal ? [{ label: otaDebt ? "Phụ thu thu tại KS" : "Phụ thu", value: formatVnd(extrasTotal) }] : []),
        { label: commissionLabel, value: formatVnd(commissionAmount) },
        ...(otaDebt
          ? [
              { label: "Công nợ OTA", value: formatVnd(otaPayable), emphasis: !extrasTotal },
              ...(extrasTotal ? [{ label: "Phụ thu (tiền mặt / CK)", value: formatVnd(extrasTotal), emphasis: true }] : []),
            ]
          : [
              ...(holdAmount ? [{ label: "Đặt cọc", value: `−${formatVnd(holdAmount)}` }] : []),
              ...(checkinAmount ? [{ label: "Thu đủ khi check-in", value: `−${formatVnd(checkinAmount)}` }] : []),
              { label: "Còn phải thu", value: formatVnd(due), emphasis: true },
            ]),
      ]
    : [
        { label: "Phải thu", value: formatVnd(bookingTotal) },
        ...(holdAmount ? [{ label: "Đặt cọc", value: `−${formatVnd(holdAmount)}` }] : []),
        ...(checkinAmount ? [{ label: "Thu đủ khi check-in", value: `−${formatVnd(checkinAmount)}` }] : []),
        { label: "Còn phải thu", value: formatVnd(due), emphasis: true },
      ];

  return (
    <form ref={formRef} action={action} className="space-y-3" onSubmit={onSubmit}>
      <input type="hidden" name="bookingId" value={defaults.bookingId} />
      <p className="text-xs font-semibold text-[#5c6665]">Thông tin khách</p>
      <Field label="Họ tên">
        <input name="guestName" required defaultValue={defaults.guestName || ""} placeholder="Nguyễn Văn A" />
      </Field>
      <Field label="SĐT">
        <input name="guestPhone" type="tel" defaultValue={defaults.guestPhone || ""} placeholder="090..." />
      </Field>
      <Field label="Nền tảng">
        <select
          name="source"
          value={source}
          onChange={(e) => {
            const next = e.target.value;
            setSource(next);
            if (otaDebtByDefault(next)) setOtaPaymentMode("debt");
          }}
        >
          {SALE_SOURCE_GROUPS.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.values.map((value) => (
                <option key={value} value={value}>
                  {SALE_SOURCE_LABEL[value]}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Field>
      {ota ? (
        <>
          <Field label="Hình thức thanh toán OTA">
            <select name="otaPaymentMode" value={otaPaymentMode} onChange={(e) => setOtaPaymentMode(e.target.value as "debt" | "hotel")}>
              <option value="debt">Công nợ OTA — OTA đã thu khách</option>
              <option value="hotel">Thanh toán tại KS — khách trả khi check-in</option>
            </select>
          </Field>
          {canEditPrice ? (
            <Field label="Tổng bill (₫)">
              <input
                name="otaTotal"
                inputMode="numeric"
                required
                value={otaTotal}
                onChange={(e) => setOtaTotal(e.target.value)}
                placeholder="0"
              />
            </Field>
          ) : null}
          <OtaCommissionFields kind={commissionKind} value={commission} onKind={setCommissionKind} onValue={setCommission} />
          <p className="-mt-1 text-xs text-[#5c6665]">
            {canEditPrice
              ? `Tổng bill ${formatVnd(roomBill)} · hoa hồng ${formatVnd(commissionAmount)} · ${otaDebt ? `công nợ OTA ${formatVnd(otaPayable)}` : `còn phải thu ${formatVnd(due)}`}`
              : `Hoa hồng phải trả đối tác, tính trên tiền phòng: ${formatVnd(commissionAmount)}`}
          </p>
        </>
      ) : (
        <>
          <input type="hidden" name="otaPaymentMode" value="debt" />
          <input type="hidden" name="otaCommissionKind" value="percent" />
          <input type="hidden" name="otaCommissionValue" value="0" />
        </>
      )}
      <label className="flex items-center gap-2">
        <input type="checkbox" name="invoiceRequested" value="1" defaultChecked={defaults.invoiceRequested} />
        <span>Xuất hóa đơn</span>
      </label>
      <p className="text-xs font-semibold text-[#5c6665]">Khách ở · tổng các phòng</p>
      <p className="text-sm">
        {stayAdults} NL{stayChildren ? ` · ${stayChildren} TE` : ""}
      </p>
      <p className="text-xs font-semibold text-[#5c6665]">Khách ăn sáng · không lớn hơn khách ở</p>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Người lớn">
          <input
            name="breakfastAdults"
            type="number"
            min={0}
            max={stayAdults}
            value={breakfastAdults}
            disabled={!anyBreakfast}
            onChange={(e) => {
              setBreakfastPaxTouched(true);
              setBreakfastAdults(e.target.value);
            }}
          />
        </Field>
        <Field label="Trẻ em">
          <input
            name="breakfastChildren"
            type="number"
            min={0}
            max={stayChildren}
            value={breakfastChildren}
            disabled={!anyBreakfast}
            onChange={(e) => {
              setBreakfastPaxTouched(true);
              setBreakfastChildren(e.target.value);
            }}
          />
        </Field>
      </div>
      {!anyBreakfast ? (
        <>
          <input type="hidden" name="breakfastAdults" value="0" />
          <input type="hidden" name="breakfastChildren" value="0" />
        </>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Ô tô">
          <input name="cars" type="number" min={0} defaultValue={defaults.cars ?? 0} />
        </Field>
        <Field label="Xe máy">
          <input name="bikes" type="number" min={0} defaultValue={defaults.bikes ?? 0} />
        </Field>
      </div>
      <BookingRoomLines
        lines={kept}
        types={types}
        picks={picks}
        setPicks={setPicks}
        dates={dates}
        setDates={setDates}
        breakfast={breakfast}
        setBreakfast={setBreakfast}
        discounts={discounts}
        setDiscounts={setDiscounts}
        optionsFor={optionsFor}
        stayOf={stayOf}
        onRemove={kept.length > 1 ? removeLine : undefined}
        capFor={capFor}
        adultsOf={adultsOf}
        childrenOf={childrenOf}
        setRoomAdults={setRoomAdults}
        setRoomChildren={setRoomChildren}
        editRate={canEditPrice && !ota}
        rates={rates}
        setRoomRate={(saleId, value) => setRates((prev) => ({ ...prev, [saleId]: value.replace(/[^\d]/g, "") }))}
      />
      {removed.length ? (
        <div className="space-y-2">
          {removed.map((saleId) => {
            const line = lines.find((row) => row.saleId === saleId);
            return (
              <div key={saleId} className="flex items-center justify-between gap-2 rounded-xl border border-[#f0d0d0] bg-[#fde8e8] px-3 py-2">
                <input type="hidden" name="removeSaleId" value={saleId} />
                <p className="text-sm font-semibold text-[#c23b3b]">
                  Xóa P.{line?.number || "—"}
                  {line?.type ? ` · ${line.type}` : ""}
                </p>
                <button
                  type="button"
                  className="text-xs font-semibold text-teal"
                  onClick={() => setRemoved((prev) => prev.filter((id) => id !== saleId))}
                >
                  Hoàn tác
                </button>
              </div>
            );
          })}
        </div>
      ) : null}
      {lockMoney ? (
        <p className="text-xs text-[#5c6665]">
          {canEditPrice
            ? "Khoản thu sửa trong danh sách giao dịch: số tiền và tài khoản nhận."
            : "Giá bán, hoa hồng và khoản thu chỉ quản lý sửa."}
        </p>
      ) : otaDebt ? (
        <>
          <input type="hidden" name="deposit" value="0" />
          <input type="hidden" name="checkinPaid" value="0" />
        </>
      ) : (
        <>
          <MoneyMethodField
            label="Đặt cọc (₫)"
            name="deposit"
            value={deposit}
            onChange={setDeposit}
            methodName="paymentMethod"
            method={payMethod}
            onMethodChange={setPayMethod}
          />
          <MoneyMethodField
            label="Thu đủ khi check-in (₫)"
            name="checkinPaid"
            value={checkinPaid}
            onChange={setCheckinPaid}
            methodName="checkinPaymentMethod"
            method={checkinPayMethod}
            onMethodChange={setCheckinPayMethod}
          />
          <p className="-mt-1 text-xs text-[#5c6665]">Hai khoản tách riêng. Nhập sai khoản nào thì sửa đúng khoản đó.</p>
        </>
      )}
      <Field label="Ghi chú">
        <textarea name="notes" rows={2} defaultValue={defaults.notes || ""} placeholder="Giờ đến, giường, xe đón..." />
      </Field>
      <p className="text-xs text-[#5c6665]">
        Sửa tên, SĐT, số khách, kênh. Đổi sang phòng bất kỳ hạng nào. Ngày, ăn sáng và chiết khấu theo từng phòng.
        {canEditPrice ? " Giá bán theo từng phòng, hoặc tổng bill và hoa hồng với OTA." : ""}
        {directRoom || directPrice ? " Đổi phòng, giá bán và hoa hồng lưu thẳng." : ""}
        {lines.length > 1 ? " Xóa bớt phòng vẫn giữ các phòng còn lại — muốn hủy hết thì dùng Hủy booking." : ""}
      </p>
      <BookingQuote
        quotes={quotes}
        extraRows={extraRows}
        booked={booked}
        bookingTotal={bookingTotal}
        depositAmount={holdAmount}
        checkinAmount={checkinAmount}
        depositPayMethod={payMethod}
        checkinPayMethod={checkinPayMethod}
        ota={ota}
        otaDebt={otaDebt}
        commissionLabel={commissionLabel}
        commissionAmount={commissionAmount}
        due={due}
        roomBill={ota ? roomBill : undefined}
      />
      <PendingSubmit className="w-full" pendingLabel="Đang lưu...">
        {confirmLabel}
      </PendingSubmit>
      {confirming ? (
        <BookingSaveDialog
          guestName={previewGuest.name}
          guestPhone={previewGuest.phone}
          source={source}
          lines={confirmLines}
          money={confirmMoney}
          note={requiresApproval && hasApprovalChange ? approvalNote : undefined}
          confirmLabel={confirmLabel}
          onCancel={() => setConfirming(false)}
          onConfirm={confirmSave}
        />
      ) : null}
    </form>
  );
}

