import assert from "node:assert/strict";
import { test } from "node:test";
import { otaCancelKeepsRevenue } from "../src/lib/sales";
import { roomRevenueReport } from "../src/lib/sales-report";

const checkIn = "2026-12-20";

function booking(partial: { status: string; source: string; keepRevenueOnCancel?: boolean }) {
  return {
    checkIn,
    checkOut: "2026-12-22",
    status: partial.status,
    source: partial.source,
    total: 2_000_000,
    roomTotal: 2_000_000,
    extrasTotal: 0,
    due: 0,
    deposit: 0,
    otaPaymentMode: "debt" as const,
    keepRevenueOnCancel: partial.keepRevenueOnCancel ?? false,
  };
}

test("OTA cancel keeps revenue only within 5 days before check-in", () => {
  assert.equal(otaCancelKeepsRevenue(checkIn, "2026-12-14"), false);
  assert.equal(otaCancelKeepsRevenue(checkIn, "2026-12-15"), true);
  assert.equal(otaCancelKeepsRevenue(checkIn, "2026-12-20"), true);
  assert.equal(otaCancelKeepsRevenue(checkIn, "2026-12-21"), false);
  assert.equal(otaCancelKeepsRevenue("", "2026-12-15"), false);
});

test("cancelled OTA booking inside the window books room revenue", () => {
  const report = roomRevenueReport(
    [booking({ status: "cancelled", source: "agoda", keepRevenueOnCancel: true })],
    "2026-12-01",
    "2027-01-01",
  );
  assert.equal(report.booked.length, 1);
  assert.equal(report.booked[0]?.total, 2_000_000);
  assert.equal(report.booked[0]?.due, 0);
});

test("cancelled OTA booking outside the window and direct cancels book no revenue", () => {
  const report = roomRevenueReport(
    [
      booking({ status: "cancelled", source: "agoda" }),
      booking({ status: "cancelled", source: "ezcloud" }),
    ],
    "2026-12-01",
    "2027-01-01",
  );
  assert.equal(report.booked.length, 0);
});
