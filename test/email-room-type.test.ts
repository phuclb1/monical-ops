import assert from "node:assert/strict";
import { test } from "node:test";
import {
  catalogTypeFor,
  extractBooking,
  isAgodaMail,
  isBookingMail,
  mappedCatalogType,
  roomTypeKey,
  unmappedRoomTypeText,
  type CatalogType,
} from "../email-agent/src/booking";

const types: CatalogType[] = [
  { type: "STANDARD", code: "standard", rooms: ["101"] },
  { type: "FAMILY", code: "family", rooms: ["301"] },
  { type: "FAMILY PLUS", code: "family-plus", rooms: ["302"] },
  { type: "FAMILY PLUS VIEW", code: "family-view", rooms: ["303"] },
  { type: "DELUXE VIEW", code: "deluxe-view", rooms: ["201"] },
];

test("room type key drops Phòng prefix, rate plan suffix and accents", () => {
  assert.equal(roomTypeKey("Phòng Standard Plus - 5DaysNonrefundable-Breakfast-Prepay"), "standard plus");
  assert.equal(roomTypeKey("Phòng Gia Đình Plus - 5Days"), "gia dinh plus");
  assert.equal(roomTypeKey("  DELUXE   VIEW "), "deluxe view");
});

test("room type matches Ops name exactly and never guesses", () => {
  assert.equal(catalogTypeFor("Deluxe View", types)?.type, "DELUXE VIEW");
  assert.equal(catalogTypeFor("Phòng Standard - 5Days", types)?.type, "STANDARD");
  assert.equal(catalogTypeFor("Superior", types), null);
});

test("bundled map resolves OTA names to Ops types", () => {
  assert.equal(catalogTypeFor("Family View", types)?.type, "FAMILY PLUS VIEW");
});

test("mapped room type wins and only resolves to an Ops type in the catalog", () => {
  const map = { "Gia Đình": "FAMILY", "Gia Đình Plus": "FAMILY PLUS", "Ghost": "NOT IN OPS", "Blank": "" };
  assert.equal(mappedCatalogType("Gia Đình", types, map)?.type, "FAMILY");
  assert.equal(mappedCatalogType("Phòng Gia Đình Plus - 5Days", types, map)?.type, "FAMILY PLUS");
  assert.equal(mappedCatalogType("Ghost", types, map), null);
  assert.equal(mappedCatalogType("Blank", types, map), null);
});

test("email agent only accepts Agoda emails and skips Trip or other channels", () => {
  const tripNew = {
    subject: "New booking - Trip",
    text: "Mã đặt phòng: 1669111005865032\nPhòng Gia Đình - 5DaysNonrefundable-Breakfast-Prepay\nNguyễn Văn A",
  };
  const tripCancel = {
    subject: "Cancelled Booking - Trip cho Nguyễn Văn A 1669111005865032",
    text: "Booking đã bị hủy",
  };
  const agodaNew = {
    subject: "New booking - Agoda",
    text: "Mã đặt phòng: 2074830771_HQ6847\nPhòng Gia Đình - 5DaysNonrefundable-Breakfast-Prepay\nNguyễn Văn A",
  };
  assert.equal(isAgodaMail(tripNew), false);
  assert.equal(isBookingMail(tripNew), false);
  assert.equal(extractBooking(tripNew), null);
  assert.equal(isBookingMail(tripCancel), false);
  assert.equal(isAgodaMail(agodaNew), true);
  assert.equal(isBookingMail(agodaNew), true);
  assert.equal(extractBooking(agodaNew)?.roomType, "Phòng Gia Đình - 5DaysNonrefundable-Breakfast-Prepay");
});

test("unmapped room type asks to fill the map file without suggesting a type", () => {
  assert.equal(
    unmappedRoomTypeText("Gia Đình"),
    'OTA ghi "Gia Đình". Chưa có trong room-type-map.json, chọn phòng cụ thể bên dưới.',
  );
});
