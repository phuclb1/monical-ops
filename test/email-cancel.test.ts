import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bookingParseLog,
  canCancelOps,
  cancelText,
  draftRoomNumbers,
  extractBooking,
  isBookingChange,
  isBookingMail,
  isCancelBooking,
  isNewBooking,
  roomsNeeded,
  amendChanges,
  amendText,
  guestBaseName,
} from "../email-agent/src/booking";

const subject = "Cancelled Booking - Agoda cho Nguyễn Hồ Thu Vân 2074830771_HQ6847";

test("Agoda Booking ID CONFIRMED/CANCELLED subjects map to new or cancel with numeric PMS code", () => {
  const confirmed = { subject: "Agoda Booking ID 1809692304 - CONFIRMED", text: "" };
  const cancelled = { subject: "Agoda Booking ID 1809641900 - CANCELLED", text: "" };
  assert.equal(isNewBooking(confirmed), true);
  assert.equal(isCancelBooking(confirmed), false);
  assert.equal(extractBooking(confirmed)?.pmsCode, "1809692304");
  assert.equal(isCancelBooking(cancelled), true);
  assert.equal(isNewBooking(cancelled), false);
  assert.equal(extractBooking(cancelled)?.pmsCode, "1809641900");
});

test("Agoda AMENDED mail is a booking change, not a new or cancel mail", () => {
  const mail = { subject: "Agoda Booking ID 1801411059 - AMENDED Hotel Country: Vietnam", text: "Customer First Name: Kong\nCustomer Last Name: Chi Leung\nCheck-in: December 24, 2026\nCheck-out: December 28, 2026" };
  assert.equal(isBookingChange(mail), true);
  assert.equal(isNewBooking(mail), false);
  assert.equal(isCancelBooking(mail), false);
  assert.equal(isBookingMail(mail), true);
  assert.equal(extractBooking(mail)?.pmsCode, "1801411059");
  assert.equal(guestBaseName("kong chi leung - Agoda - 1801411059_HQ6847"), "kong chi leung");
  const draft = extractBooking(mail);
  assert.ok(draft);
  const ops = {
    id: "1",
    code: "BK-11-265",
    guestName: "kong chi leung - Agoda - 1801411059_HQ6847",
    checkIn: "2026-12-24",
    checkOut: "2026-12-27",
    adults: 2,
    children: 0,
    total: 1000000,
    rooms: [{ saleId: "s1", roomNumber: "105", roomType: "STANDARD", checkIn: "2026-12-24", checkOut: "2026-12-27", adults: 2, children: 0, breakfast: true }],
  };
  draft.checkOut = "2026-12-28";
  draft.adults = 2;
  const changes = amendChanges(ops, draft, "STANDARD");
  assert.equal(changes.some((row) => row.includes("Trả:")), true);
  assert.match(amendText(draft, ops, changes), /Bấm xác nhận để sửa booking trên Ops/);
});

test("new Agoda mail logs total, room count, commission and debt", () => {
  const mail = {
    subject: "Agoda Booking ID 1809645316 - CONFIRMED",
    text: [
      "Booking ID: 1809645316",
      "Customer First Name: Lan",
      "Customer Last Name: Nguyen",
      "Check-in: February 9, 2027",
      "Check-out: February 11, 2027",
      "Number of Rooms: 2",
      "Room Type: Deluxe",
      "Selling Amount: VND 2.400.000",
      "Commission: VND 360.000",
      "Payment Collect: Agoda",
    ].join("\n"),
  };
  const draft = extractBooking(mail);
  assert.ok(draft);
  assert.equal(draft.guestName, "Lan Nguyen");
  assert.equal(draft.checkIn, "2027-02-09");
  assert.equal(draft.checkOut, "2027-02-11");
  assert.equal(draft.roomCount, 2);
  assert.equal(draft.total, 2400000);
  assert.equal(draft.commission, 360000);
  assert.equal(draft.debt, 2040000);
  assert.deepEqual(bookingParseLog("new", draft), {
    kind: "new",
    pmsCode: "1809645316",
    guestName: "Lan Nguyen",
    checkIn: "2027-02-09",
    checkOut: "2027-02-11",
    total: 2400000,
    roomCount: 2,
    rooms: ["Deluxe", "Deluxe"],
    commission: 360000,
    commissionKind: "amount",
    debt: 2040000,
  });
});

test("parses check-in from glued Agoda subject and multi-room create payload", () => {
  const mail = {
    subject:
      "Fwd: Agoda Booking ID 1809645316 - CONFIRMED Hotel Country: VietnamCheck-in February 9, 2027 / Language_English",
    text: [
      "Check-out: February 11, 2027",
      "Number of Rooms: 2",
      "Room Type: Deluxe",
      "Customer First Name: Lan",
      "Customer Last Name: Nguyen",
      "Selling Amount: VND 2.400.000",
      "Commission: VND 360.000",
    ].join("\n"),
  };
  const draft = extractBooking(mail);
  assert.ok(draft);
  assert.equal(draft.checkIn, "2027-02-09");
  assert.equal(draft.checkOut, "2027-02-11");
  assert.equal(draft.roomCount, 2);
  draft.roomNumbers = ["201", "202"];
  draft.roomNumber = "201";
  assert.equal(draftRoomNumbers(draft).join(","), "201,202");
  assert.equal(roomsNeeded(draft), 2);
});

test("cancel mail with zero charge can cancel Ops; non-zero keeps revenue", () => {
  const free = extractBooking({
    subject: "Agoda Booking ID 1808804258 - CANCELLED",
    text: "Cancellation Charge: VND 0\nCustomer First Name: A\nCustomer Last Name: B\nBooking ID: 1808804258",
  });
  const paid = extractBooking({
    subject: "Agoda Booking ID 1808804258 - CANCELLED",
    text: "Cancellation Charge: VND 1.200.000\nCustomer First Name: A\nCustomer Last Name: B\nBooking ID: 1808804258",
  });
  assert.ok(free);
  assert.ok(paid);
  assert.equal(free.cancellationCharge, 0);
  assert.equal(canCancelOps(free), true);
  assert.match(cancelText(free, { id: "1", code: "BK-1" }), /Cancellation Charge: 0 VND/);
  assert.equal(paid.cancellationCharge, 1200000);
  assert.equal(canCancelOps(paid), false);
  assert.match(cancelText(paid, { id: "1", code: "BK-1" }), /vẫn tính doanh thu/);
  assert.equal(bookingParseLog("cancel", paid).action, "cancel_keep_revenue");
});

test("cancel mail reads the channel code from the subject when the body has none", () => {
  const mail = { subject, text: "Booking đã bị hủy\nNguyễn Hồ Thu Vân" };
  assert.equal(isCancelBooking(mail), true);
  assert.equal(extractBooking(mail)?.pmsCode, "2074830771_HQ6847");
});

test("cancel mail keeps the body code when present", () => {
  const mail = { subject, text: "Mã đặt phòng: 9988776655_AB12\nNguyễn Hồ Thu Vân" };
  assert.equal(extractBooking(mail)?.pmsCode, "9988776655_AB12");
});

test("cancel text asks for confirmation before cancelling the Ops code", () => {
  const draft = extractBooking({ subject, text: "" });
  assert.ok(draft);
  const text = cancelText(draft, { id: "3f2a9c1e-0000-4000-8000-000000000000", code: "BK-12-345" });
  assert.match(text, /Tôi sẽ huỷ mã Ops BK-12-345\. Bấm xác nhận để huỷ\./);
  assert.match(text, /\/sales\/bookings\/3f2a9c1e-0000-4000-8000-000000000000$/);
});

test("cancel text reports when no Ops booking matches", () => {
  const draft = extractBooking({ subject, text: "" });
  assert.ok(draft);
  assert.match(cancelText(draft, null), /Chưa thấy booking này trên Ops, không có gì để huỷ\./);
});
