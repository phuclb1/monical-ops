import assert from "node:assert/strict";
import { test } from "node:test";
import { cancelText, extractBooking, isCancelBooking } from "../email-agent/src/booking";

const subject = "Cancelled Booking - Agoda cho Nguyễn Hồ Thu Vân 2074830771_HQ6847";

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
