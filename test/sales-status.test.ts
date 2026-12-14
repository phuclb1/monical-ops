import assert from "node:assert/strict";
import { test } from "node:test";
import { legacyPaxAssignments } from "../src/db/split-legacy-pax";
import {
  bookingKey,
  clampBreakfastPax,
  clampRoomAdults,
  clampStayPax,
  defaultCheckout,
  roomStayPax,
  splitBookingAdults,
  splitBookingChildren,
  bookingStayPax,
  formatOpsBookingCode,
  groupByBooking,
  billableSaleRows,
  isActiveSaleStatus,
  isGanttSaleStatus,
  isLegacyOpsBookingCode,
  isOpsBookingCode,
  isOtaDebt,
  otaDebtByDefault,
  otaMoneySplit,
  guestCheckoutDue,
  occupiesNight,
  parseOpsBookingCode,
  summarizeSalesNight,
  isOtaSource,
  parseSaleSource,
  quoteLinesBySaleId,
  rangesOverlap,
  rollupBookingStatus,
  rateForRoomMove,
  roomMoveKind,
  saleStatusToStay,
  stayBlocksAvailability,
} from "../src/lib/sales";

test("stay windows and active statuses", () => {
  assert.equal(rangesOverlap("2026-09-19", "2026-09-21", "2026-09-20", "2026-09-22"), true);
  assert.equal(rangesOverlap("2026-09-19", "2026-09-20", "2026-09-20", "2026-09-21"), false);
  assert.equal(occupiesNight("2026-09-19", "2026-09-21", "2026-09-20"), true);
  assert.equal(occupiesNight("2026-09-19", "2026-09-21", "2026-09-21"), false);
  const night = summarizeSalesNight(
    [
      { id: "r1", opsStatus: "vacant_clean" },
      { id: "r2", opsStatus: "vacant_clean" },
      { id: "r3", opsStatus: "ooo" },
    ],
    [
      { id: "s1", roomId: "r1", status: "inhouse", checkIn: "2026-09-19", checkOut: "2026-09-21" },
      { id: "s2", roomId: "r2", status: "reserved", checkIn: "2026-09-22", checkOut: "2026-09-23" },
    ],
    "2026-09-20",
    new Map([["s1", { nights: 2, total: 1_600_000 }]]),
  );
  assert.equal(night.inhouse, 1);
  assert.equal(night.vacant, 1);
  assert.equal(night.ooo, 1);
  assert.equal(night.sold, 1);
  assert.equal(night.revenue, 800_000);
  assert.deepEqual(
    billableSaleRows([
      { id: "departed", status: "departed" },
      { id: "inhouse", status: "inhouse" },
      { id: "reserved", status: "reserved" },
      { id: "cancelled", status: "cancelled" },
    ]).map((row) => row.id),
    ["departed", "inhouse", "reserved"],
  );
  assert.equal(billableSaleRows([{ id: "cancelled", status: "cancelled" }]).length, 1);
  assert.equal(isActiveSaleStatus("reserved"), true);
  assert.equal(isActiveSaleStatus("cancelled"), false);
  assert.equal(isGanttSaleStatus("departed"), true);
  assert.equal(isGanttSaleStatus("no_show"), true);
  assert.equal(isGanttSaleStatus("cancelled"), false);
});

test("OTA / walk-in source aliases and booking codes", () => {
  assert.equal(parseSaleSource("Traveloka"), "traveloka");
  assert.equal(parseSaleSource("Trip.com"), "trip");
  assert.equal(parseSaleSource("Ctrip"), "trip");
  assert.equal(parseSaleSource("Tripadvisor"), "ota");
  assert.equal(otaDebtByDefault("agoda"), true);
  assert.equal(otaDebtByDefault("traveloka"), true);
  assert.equal(otaDebtByDefault("trip"), true);
  assert.equal(otaDebtByDefault("booking"), false);
  assert.equal(parseSaleSource("vãng lai"), "walk_in");
  assert.equal(parseSaleSource("fb"), "facebook");
  assert.equal(parseSaleSource("TikTok"), "tiktok");
  assert.equal(isOtaSource("agoda"), true);
  assert.equal(isOtaSource("ota"), true);
  assert.equal(isOtaSource("tiktok"), false);
  assert.equal(isOtaSource("walk_in"), false);
  assert.equal(isOtaDebt("agoda", "debt"), true);
  assert.equal(isOtaDebt("agoda", "hotel"), false);
  assert.equal(isOtaDebt("walk_in", "debt"), false);
  assert.equal(guestCheckoutDue(750_000, "walk_in"), 750_000);
  assert.equal(guestCheckoutDue(750_000, "agoda", "hotel"), 750_000);
  assert.equal(guestCheckoutDue(750_000, "agoda", "debt"), 0);
  assert.equal(guestCheckoutDue(0, "walk_in"), 0);
  assert.equal(
    guestCheckoutDue(850_000, "agoda", "debt", { roomTotal: 750_000, extrasTotal: 100_000, deposit: 0 }),
    100_000,
  );
  assert.equal(
    guestCheckoutDue(750_000, "agoda", "debt", { roomTotal: 750_000, extrasTotal: 100_000, deposit: 100_000 }),
    0,
  );
  const split = otaMoneySplit({
    source: "agoda",
    otaPaymentMode: "debt",
    roomTotal: 1_000_000,
    extrasTotal: 150_000,
    guestCollected: 50_000,
    otaCollected: 0,
  });
  assert.equal(split.otaDue, 1_000_000);
  assert.equal(split.guestDue, 100_000);
  assert.equal(
    otaMoneySplit({
      source: "agoda",
      otaPaymentMode: "debt",
      roomTotal: 1_530_000,
      otaCommissionKind: "amount",
      otaCommissionValue: 306_000,
      otaCollected: 1_224_000,
    }).otaDue,
    0,
  );
  assert.equal(
    otaMoneySplit({
      source: "agoda",
      otaPaymentMode: "debt",
      roomTotal: 1_000_000,
      otaCommissionKind: "percent",
      otaCommissionValue: 18,
    }).otaDue,
    820_000,
  );
  assert.equal(
    otaMoneySplit({
      source: "agoda",
      otaPaymentMode: "debt",
      roomTotal: 1_000_000,
      extrasTotal: 150_000,
      guestCollected: 150_000,
      otaCollected: 1_000_000,
    }).due,
    0,
  );
  assert.equal(parseSaleSource("dien thoai"), "phone");
  assert.equal(formatOpsBookingCode(3, 9), "BK-09-3");
  assert.deepEqual(parseOpsBookingCode("BK-09-3"), { month: 9, seq: 3 });
  assert.deepEqual(parseOpsBookingCode("BK-12/9"), { seq: 12, month: 9 });
  assert.equal(isOpsBookingCode("BK-09-3"), true);
  assert.equal(isLegacyOpsBookingCode("BK-12/9"), true);
  assert.equal(isOpsBookingCode("EZ-1"), false);
  assert.equal(bookingKey({ id: "sale-1", bookingId: "bk-1" }), "bk-1");
});

test("pax clamp, rollup, grouping, room move", () => {
  assert.deepEqual(clampStayPax(0, -1), { adults: 1, children: 0 });
  assert.equal(clampRoomAdults(undefined, 2), 2);
  assert.equal(clampRoomAdults(4, 2), 2);
  assert.equal(clampRoomAdults(1, 4), 1);
  assert.deepEqual(roomStayPax(2, undefined, 1), { adults: 2, children: 1 });
  assert.deepEqual(splitBookingAdults(4, [2, 2]), [2, 2]);
  assert.deepEqual(splitBookingAdults(3, [2, 2]), [2, 1]);
  assert.deepEqual(splitBookingAdults(1, [2, 4, 2, 4]), [1, 1, 1, 1]);
  assert.deepEqual(splitBookingChildren(3, 2), [2, 1]);
  assert.deepEqual(bookingStayPax([{ adults: 1, children: 0 }, { adults: 2, children: 1 }]), { adults: 3, children: 1 });
  assert.deepEqual(
    bookingStayPax([
      { adults: 2, children: 0, checkIn: "2026-10-20", checkOut: "2026-10-21" },
      { adults: 2, children: 1, checkIn: "2026-10-21", checkOut: "2026-10-22" },
    ]),
    { adults: 2, children: 1 },
  );
  assert.deepEqual(
    bookingStayPax([
      { adults: 2, children: 0, checkIn: "2026-10-20", checkOut: "2026-10-22" },
      { adults: 2, children: 1, checkIn: "2026-10-20", checkOut: "2026-10-22" },
    ]),
    { adults: 4, children: 1 },
  );
  const caps = new Map<string, number>([["DELUXE", 2], ["FAMILY", 4]]);
  const split = legacyPaxAssignments(
    [
      { id: "a", bookingId: "bk", roomNumber: "301", typeName: "DELUXE", adults: 4, children: 0, breakfast: false, breakfastAdults: 0, breakfastChildren: 0 },
      { id: "b", bookingId: "bk", roomNumber: "401", typeName: "DELUXE", adults: 4, children: 0, breakfast: false, breakfastAdults: 0, breakfastChildren: 0 },
    ],
    caps,
  );
  assert.deepEqual(split.map((row) => row.adults), [2, 2]);
  const clamped = legacyPaxAssignments(
    [
      { id: "a", bookingId: "bk2", roomNumber: "301", typeName: "DELUXE", adults: 1, children: 0, breakfast: false, breakfastAdults: 0, breakfastChildren: 0 },
      { id: "b", bookingId: "bk2", roomNumber: "401", typeName: "DELUXE", adults: 4, children: 0, breakfast: false, breakfastAdults: 0, breakfastChildren: 0 },
    ],
    caps,
  );
  assert.deepEqual(clamped.map((row) => [row.id, row.adults]), [["a", 1], ["b", 2]]);
  assert.deepEqual(clampBreakfastPax(2, 1, 9, 9, true), { adults: 2, children: 1 });
  assert.deepEqual(clampBreakfastPax(2, 1, 1, 0, false), { adults: 0, children: 0 });
  assert.equal(rollupBookingStatus(["cancelled", "inhouse", "reserved"]), "inhouse");
  assert.equal(rollupBookingStatus(["cancelled"]), "cancelled");
  assert.equal(saleStatusToStay("reserved"), "arriving");
  assert.equal(saleStatusToStay("no_show"), "no_show");
  assert.equal(saleStatusToStay("cancelled"), "departed");
  assert.equal(
    stayBlocksAvailability(
      { roomId: "r-301", pmsCode: "BK-09-68", status: "arriving" },
      [{ roomId: "r-301", pmsCode: "BK-09-68", status: "cancelled" }],
    ),
    false,
  );
  assert.equal(
    stayBlocksAvailability(
      { roomId: "r-301", pmsCode: "BK-09-68", status: "arriving" },
      [{ roomId: "r-301", pmsCode: "BK-09-68", status: "no_show" }],
    ),
    false,
  );
  assert.equal(
    stayBlocksAvailability(
      { roomId: "r-301", pmsCode: "BK-10-2", status: "arriving" },
      [{ roomId: "r-301", pmsCode: "BK-10-2", status: "reserved" }],
    ),
    true,
  );
  assert.equal(
    stayBlocksAvailability({ roomId: "r-301", pmsCode: "BK-09-68", status: "departed" }, []),
    false,
  );
  assert.equal(stayBlocksAvailability({ roomId: "r-301", pmsCode: "BK-orphan", status: "arriving" }, []), true);
  assert.equal(saleStatusToStay("inhouse", { checkOut: "2026-09-19", date: "2026-09-19" }), "departing");
  assert.equal(defaultCheckout("2026-09-19"), "2026-09-20");

  const types = [
    { name: "Deluxe", sortOrder: 2, baseRate: 800_000 },
    { name: "Suite", sortOrder: 1, baseRate: 1_200_000 },
  ];
  assert.equal(roomMoveKind("Deluxe", "Deluxe", types), "same");
  assert.equal(roomMoveKind("Deluxe", "Suite", types), "upgrade");
  assert.equal(roomMoveKind("Suite", "Deluxe", types), "downgrade");
  assert.equal(roomMoveKind("Deluxe", "Unknown", types), null);
  assert.equal(rateForRoomMove("same", 1_200_000, 800_000), 800_000);
  assert.equal(rateForRoomMove("upgrade", 1_200_000, 800_000), 1_200_000);
  assert.equal(rateForRoomMove("downgrade", 800_000, 1_200_000), 800_000);
  assert.equal(rateForRoomMove("upgrade", 1_200_000, 800_000, true), 800_000);
  assert.equal(rateForRoomMove("downgrade", 800_000, 1_200_000, true), 1_200_000);

  const grouped = groupByBooking([
    { id: "a", bookingId: "bk" },
    { id: "b", bookingId: "bk" },
    { id: "c", bookingId: null },
  ]);
  assert.equal(grouped.length, 2);
  assert.equal(grouped.find((row) => row.id === "bk")?.rooms.length, 2);

  const quotes = quoteLinesBySaleId([
    { id: "a", bookingId: "bk", rate: 1_000_000, checkIn: "2026-09-19", checkOut: "2026-09-20" },
    { id: "b", bookingId: "bk", rate: 500_000, checkIn: "2026-09-19", checkOut: "2026-09-20" },
  ]);
  assert.equal(quotes.get("a")?.total, 1_000_000);
  assert.equal(quotes.get("b")?.total, 500_000);
});
