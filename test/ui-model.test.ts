import assert from "node:assert/strict";
import { test } from "node:test";
import { ganttBarBlocksNights, ganttBarTone, ganttSections, quoteTotal, rangeOpen, saleTitle, type GanttRow } from "../src/components/room-gantt/model";
import {
  clipNightPicks,
  groupRoomsByType,
  parseDiscountState,
  peakStayPax,
  roomAvailabilityTable,
  roomOpen,
  roomTypeAvailability,
  segmentsFromPicks,
  toggleNightPick,
  uncoveredNights,
} from "../src/components/sale-form/shared";

const room = (id: string, number: string, type: string, floor: number): GanttRow["room"] => ({
  id,
  number,
  type,
  floor,
  opsStatus: "vacant",
});

test("sale-form shared: discount parse, grouping, occupancy", () => {
  assert.deepEqual(parseDiscountState("percent", 10), { kind: "percent", value: "10" });
  assert.deepEqual(parseDiscountState("percent", 150), { kind: "amount", value: "150" });
  const grouped = groupRoomsByType(
    [
      { id: "1", number: "202", type: "Deluxe" },
      { id: "2", number: "101", type: "Standard" },
      { id: "3", number: "102", type: "Standard" },
    ],
    [
      { name: "Standard", sortOrder: 1, baseRate: 1, weekendRate: 1 },
      { name: "Deluxe", sortOrder: 2, baseRate: 1, weekendRate: 1 },
    ],
  );
  assert.deepEqual(
    grouped.map((row) => [row.type, row.rooms.map((item) => item.number)]),
    [
      ["Standard", ["101", "102"]],
      ["Deluxe", ["202"]],
    ],
  );
  const groupedByPrice = groupRoomsByType(
    [
      { id: "1", number: "301", type: "Suite" },
      { id: "2", number: "101", type: "Standard" },
      { id: "3", number: "201", type: "Deluxe" },
      { id: "4", number: "401", type: "Unpriced" },
    ],
    [
      { name: "Suite", sortOrder: 1, baseRate: 1_500_000, weekendRate: 1_800_000 },
      { name: "Deluxe", sortOrder: 2, baseRate: 900_000, weekendRate: 1_100_000 },
      { name: "Standard", sortOrder: 3, baseRate: 600_000, weekendRate: 700_000 },
      { name: "Unpriced", sortOrder: 0, baseRate: 0, weekendRate: 0 },
    ],
  );
  assert.deepEqual(
    groupedByPrice.map((row) => row.type),
    ["Standard", "Deluxe", "Suite", "Unpriced"],
  );
  assert.equal(
    roomOpen("r1", "2026-09-19", "2026-09-21", [{ roomId: "r1", checkIn: "2026-09-20", checkOut: "2026-09-22" }]),
    false,
  );
  assert.equal(
    roomOpen("r1", "2026-09-19", "2026-09-20", [{ roomId: "r1", checkIn: "2026-09-20", checkOut: "2026-09-22" }]),
    true,
  );
});

test("sale-form shared: room-type availability shows whole stay and each night", () => {
  const rooms = [
    { id: "s1", number: "101", type: "Standard" },
    { id: "s2", number: "102", type: "Standard" },
    { id: "s3", number: "103", type: "Standard", opsStatus: "ooo" },
    { id: "d1", number: "201", type: "Deluxe" },
  ];
  const types = [
    { name: "Standard", sortOrder: 1, baseRate: 1, weekendRate: 1 },
    { name: "Deluxe", sortOrder: 2, baseRate: 1, weekendRate: 1 },
  ];
  const busy = [
    { roomId: "s1", checkIn: "2026-09-20", checkOut: "2026-09-21" },
    { roomId: "s2", checkIn: "2026-09-19", checkOut: "2026-09-20" },
  ];
  const availability = roomTypeAvailability(rooms, types, "2026-09-19", "2026-09-21", busy);

  assert.deepEqual(availability, [
    {
      type: "Standard",
      total: 2,
      available: 0,
      nights: [
        { date: "2026-09-19", available: 1 },
        { date: "2026-09-20", available: 1 },
      ],
    },
    {
      type: "Deluxe",
      total: 1,
      available: 1,
      nights: [
        { date: "2026-09-19", available: 1 },
        { date: "2026-09-20", available: 1 },
      ],
    },
  ]);

  assert.deepEqual(roomAvailabilityTable(rooms, types, "2026-09-19", "2026-09-21", busy), [
    {
      roomId: "s1",
      number: "101",
      type: "Standard",
      nights: [
        { date: "2026-09-19", available: true },
        { date: "2026-09-20", available: false },
      ],
    },
    {
      roomId: "s2",
      number: "102",
      type: "Standard",
      nights: [
        { date: "2026-09-19", available: false },
        { date: "2026-09-20", available: true },
      ],
    },
    {
      roomId: "d1",
      number: "201",
      type: "Deluxe",
      nights: [
        { date: "2026-09-19", available: true },
        { date: "2026-09-20", available: true },
      ],
    },
  ]);
});

test("sale-form shared: one booking can split a stay across rooms", () => {
  const grid = roomAvailabilityTable(
    [
      { id: "a", number: "101", type: "Standard" },
      { id: "b", number: "102", type: "Standard" },
    ],
    [{ name: "Standard", sortOrder: 1, baseRate: 1, weekendRate: 1 }],
    "2026-09-19",
    "2026-09-21",
    [{ roomId: "a", checkIn: "2026-09-20", checkOut: "2026-09-21" }],
  );
  let picks = toggleNightPick({}, "a", "2026-09-19");
  picks = toggleNightPick(picks, "b", "2026-09-20");
  assert.deepEqual(segmentsFromPicks(picks), {
    segments: [
      { roomId: "a", checkIn: "2026-09-19", checkOut: "2026-09-20", nights: ["2026-09-19"] },
      { roomId: "b", checkIn: "2026-09-20", checkOut: "2026-09-21", nights: ["2026-09-20"] },
    ],
    gappedRoomIds: [],
  });
  assert.deepEqual(uncoveredNights(["2026-09-19", "2026-09-20"], picks), []);

  const gapped = toggleNightPick(toggleNightPick({}, "a", "2026-09-19"), "a", "2026-09-21");
  assert.deepEqual(segmentsFromPicks(gapped).gappedRoomIds, ["a"]);
  assert.deepEqual(segmentsFromPicks(gapped).segments, []);

  assert.deepEqual(clipNightPicks({ a: ["2026-09-19", "2026-09-20"], b: ["2026-09-19"] }, grid), {
    a: ["2026-09-19"],
    b: ["2026-09-19"],
  });
  assert.deepEqual(
    peakStayPax([
      { nights: ["2026-09-19"], adults: 2, children: 1 },
      { nights: ["2026-09-20"], adults: 2, children: 1 },
    ]),
    { adults: 2, children: 1 },
  );
  assert.deepEqual(
    peakStayPax([
      { nights: ["2026-09-19"], adults: 2, children: 0 },
      { nights: ["2026-09-19"], adults: 2, children: 1 },
    ]),
    { adults: 4, children: 1 },
  );
});

test("gantt model: sections, title, quote, open range", () => {
  const rows: GanttRow[] = [
    { room: room("a", "202", "Deluxe", 2), bars: [] },
    {
      room: room("b", "101", "Standard", 1),
      bars: [{ sale: { id: "s1", roomId: "b", guestName: "Hà", status: "reserved", checkIn: "2026-09-19", checkOut: "2026-09-21", rate: 1 }, start: 0, end: 2, nightStart: 0, nightEnd: 2 }],
    },
  ];
  const byFloor = ganttSections(rows, [], "floor");
  assert.deepEqual(
    byFloor.map((section) => section.label),
    ["Tầng 1", "Tầng 2"],
  );
  const byType = ganttSections(rows, [{ name: "Standard", sortOrder: 1, baseRate: 1, weekendRate: 1 }, { name: "Deluxe", sortOrder: 2, baseRate: 1, weekendRate: 1 }], "type");
  assert.equal(byType[0].label, "Standard");
  assert.match(saleTitle({ id: "s", roomId: "b", guestName: "Hà", status: "reserved", checkIn: "2026-09-19", checkOut: "2026-09-21", rate: 1, cars: 1 }), /Hà · .+ · 1 ô tô/);
  assert.match(saleTitle({ id: "s", roomId: "b", guestName: "Nam", status: "departed", checkIn: "2026-09-17", checkOut: "2026-09-19", rate: 1 }), /đã trả phòng/);
  assert.match(saleTitle({ id: "s", roomId: "b", guestName: "Lan", status: "no_show", checkIn: "2026-09-17", checkOut: "2026-09-19", rate: 1 }), /no-show/);
  assert.equal(ganttBarTone("reserved"), "reserved");
  assert.equal(ganttBarTone("inhouse"), "inhouse");
  assert.equal(ganttBarTone("departed"), "departed");
  assert.equal(ganttBarTone("no_show"), "no_show");
  assert.equal(ganttBarBlocksNights("reserved"), true);
  assert.equal(ganttBarBlocksNights("departed"), false);
  assert.equal(ganttBarBlocksNights("no_show"), false);
  assert.equal(
    quoteTotal({ id: "s", roomId: "b", guestName: "Hà", status: "reserved", checkIn: "2026-09-19", checkOut: "2026-09-21", rate: 1_000_000 }, 1_000_000, "2026-09-19", "2026-09-21"),
    2_000_000,
  );
  assert.equal(rangeOpen(rows[1], 0, 2, "other", 7), false);
  assert.equal(rangeOpen(rows[1], 0, 2, "s1", 7), true);
  assert.equal(rangeOpen({ ...rows[1], room: { ...rows[1].room, opsStatus: "ooo" } }, 3, 1, "s1", 7), false);
  assert.equal(
    rangeOpen(
      {
        ...rows[1],
        bars: [
          {
            sale: { id: "gone", roomId: "b", guestName: "Cũ", status: "departed", checkIn: "2026-09-19", checkOut: "2026-09-21", rate: 1 },
            start: 0,
            end: 2,
            nightStart: 0,
            nightEnd: 2,
          },
        ],
      },
      0,
      2,
      "other",
      7,
    ),
    true,
  );
});
