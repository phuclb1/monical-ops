import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeZaloGroups, normalizeZaloMessages, scheduleIsDue, zaloBookingImage, zaloCreatedEvent } from "../src/lib/zalo-messages";

const at = (hhmm: string) => {
  const [hour, minute] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(2026, 8, 29, hour - 7, minute));
};

test("tin hằng ngày đến giờ trong cửa sổ 20 phút và chưa gửi hôm nay", () => {
  const message = { enabled: true, kind: "schedule" as const, time: "07:00", lastSentOn: "" };
  assert.equal(scheduleIsDue(message, at("06:59")), false);
  assert.equal(scheduleIsDue(message, at("07:00")), true);
  assert.equal(scheduleIsDue(message, at("07:19")), true);
  assert.equal(scheduleIsDue(message, at("07:20")), false);
  assert.equal(scheduleIsDue({ ...message, lastSentOn: "2026-09-29" }, at("07:05")), false);
  assert.equal(scheduleIsDue({ ...message, enabled: false }, at("07:05")), false);
  assert.equal(scheduleIsDue({ ...message, kind: "trigger" }, at("07:05")), false);
});

test("nhóm và tin đọc từ cấu hình cũ khi chưa có bản mới", () => {
  const legacy = [
    { key: "reception", groupId: "111", groupName: "Lễ tân", template: "Hôm nay có {{checkin}} phòng check-in\n{{dsCheckin}}" },
    { key: "booking", groupId: "222", groupName: "Booking", template: "Đã tạo booking {{ma}}" },
  ];
  const groups = normalizeZaloGroups(undefined, legacy);
  assert.deepEqual(
    groups.map((group) => [group.slot, group.groupId, group.groupName]),
    [
      ["reception", "111", "Lễ tân"],
      ["booking", "222", "Booking"],
      ["accounting", "", ""],
    ],
  );
  const messages = normalizeZaloMessages(undefined, legacy);
  const daily = messages.find((item) => item.id === "daily-reception");
  const created = messages.find((item) => item.id === "booking-created");
  const createdOta = messages.find((item) => item.id === "booking-created-ota");
  assert.equal(daily?.template.includes("{{dsCheckin}}"), true);
  assert.equal(daily?.time, "07:00");
  assert.equal(daily?.kind, "schedule");
  assert.equal(created?.template, "Đã tạo booking {{ma}}\nNgười tạo: {{tao}}");
  assert.equal(created?.event, "booking_created");
  assert.equal(created?.group, "booking");
  assert.equal(createdOta?.event, "booking_created_ota");
  assert.equal(createdOta?.group, "booking");
  assert.equal(
    createdOta?.template,
    "Khách: {{khach}}\nPhòng: {{phong}}\nNhận {{nhan}} · trả {{tra}}\nĂn sáng: {{anSang}}\nTổng: {{tong}}\nHoa hồng: {{hoaHong}}\nPhải thu: {{congNo}}",
  );
  assert.equal(zaloCreatedEvent(false), "booking_created");
  assert.equal(zaloCreatedEvent(true), "booking_created_ota");
  const updated = messages.find((item) => item.id === "booking-updated");
  assert.equal(updated?.template, "Sửa booking {{ma}}\n{{suaGi}}\nNgười sửa: {{sua}}\nNgười duyệt: {{duyet}}");
  const checkinPaid = messages.find((item) => item.id === "booking-checkin-paid");
  assert.equal(checkinPaid?.event, "booking_checkin_paid");
  assert.equal(checkinPaid?.group, "booking");
  assert.match(checkinPaid?.template || "", /Đã check-in và thu đủ \{\{ma\}\}/);
  assert.match(checkinPaid?.template || "", /Người check-in: \{\{checkinBoi\}\}/);
  assert.match(checkinPaid?.template || "", /Người thu đủ: \{\{thuBoi\}\}/);
  const cancelled = messages.find((item) => item.id === "booking-cancelled");
  assert.equal(cancelled?.event, "booking_cancelled");
  assert.equal(cancelled?.group, "booking");
  assert.match(cancelled?.template || "", /Đã hủy booking \{\{ma\}\}/);
  assert.match(cancelled?.template || "", /Người hủy: \{\{huyBoi\}\}/);
  assert.equal(zaloBookingImage("booking_created", { sourceEmailImage: "new-shot", cancelSourceEmailImage: "cancel-shot" }), "new-shot");
  assert.equal(zaloBookingImage("booking_created_ota", { sourceEmailImage: "new-shot", cancelSourceEmailImage: "cancel-shot" }), "new-shot");
  assert.equal(zaloBookingImage("booking_cancelled", { sourceEmailImage: "new-shot", cancelSourceEmailImage: "cancel-shot" }), "cancel-shot");
  assert.equal(zaloBookingImage("booking_cancelled", { sourceEmailImage: "new-shot" }), "");
  assert.equal(zaloBookingImage("booking_updated", { sourceEmailImage: "new-shot", cancelSourceEmailImage: "cancel-shot" }), "");

  const moneyIn = messages.find((item) => item.id === "money-in");
  assert.equal(moneyIn?.event, "money_in");
  assert.equal(moneyIn?.group, "accounting");
  assert.equal(
    moneyIn?.template,
    "Tài khoản công ty đã nhận khoản tiền {{soTien}} từ tài khoản {{taiKhoan}} của ngân hàng {{nganHang}}\nNội dung CK: {{noiDung}}",
  );
  const savedMoney = normalizeZaloMessages([
    {
      id: "money-in",
      template: "Có tiền vào tài khoản\nNgân hàng: {{nganHang}}\nSố TK: {{soTk}}\nSố tiền: {{soTien}}\nNội dung: {{noiDung}}\nLúc: {{luc}}\nSố dư: {{soDu}}\nMã GD: {{maGd}}",
    },
  ]);
  assert.equal(savedMoney.find((item) => item.id === "money-in")?.template, moneyIn?.template);
  const savedSentence = normalizeZaloMessages([
    {
      id: "money-in",
      template: "Tài khoản công ty đã nhận khoản tiền {{soTien}} từ tài khoản {{taiKhoan}} của ngân hàng {{nganHang}}",
    },
  ]);
  assert.equal(savedSentence.find((item) => item.id === "money-in")?.template, moneyIn?.template);
  const savedCreated = normalizeZaloMessages([
    {
      id: "booking-created",
      template:
        "Đã tạo booking {{ma}}\nKhách: {{khach}}\nPhòng: {{phong}}\nNhận {{nhan}} · trả {{tra}}\nĂn sáng: {{anSang}}\nTổng: {{tong}}\nTổng sau chiết khấu: {{tongSauCk}}\nCọc: {{coc}}\nPhải thu: {{phaiThu}}\nNgười tạo: {{tao}}",
    },
  ]);
  assert.match(savedCreated.find((item) => item.id === "booking-created")?.template || "", /\{\{tien\}\}/);
  const savedOld = normalizeZaloMessages([
    {
      id: "booking-checkin-paid",
      template: "Đã check-in và thu đủ {{ma}}\nKhách: {{khach}}\nPhòng: {{phong}}\nNhận {{nhan}} · trả {{tra}}\nĐã thu: {{daThu}}\nNgười ghi nhận: {{xuLy}}",
    },
  ]);
  assert.match(savedOld.find((item) => item.id === "booking-checkin-paid")?.template || "", /Người thu đủ: \{\{thuBoi\}\}/);
});
