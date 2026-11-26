import assert from "node:assert/strict";
import { test } from "node:test";
import { otaRevenueReport, parseOtaReportQuery } from "../src/lib/sales-report";

const stay = {
  id: "b-agoda",
  guestName: "Lan",
  pmsCode: "AG1",
  source: "agoda",
  status: "reserved",
  checkIn: "2026-11-02",
  checkOut: "2026-11-04",
  nights: 2,
  roomLabel: "P.101",
  total: 1_080_000,
  due: 0,
  deposit: 0,
  roomTotal: 1_080_000,
  extrasTotal: 0,
  otaPaymentMode: "debt",
  otaCommissionKind: "percent",
  otaCommissionValue: 15,
};

test("báo cáo OTA bỏ booking trực tiếp và lọc theo kênh", () => {
  const rows = [
    stay,
    { ...stay, id: "b-walk", guestName: "Walk", source: "walk_in", pmsCode: "W1" },
    { ...stay, id: "b-booking", guestName: "Minh", source: "booking", pmsCode: "BK1", checkIn: "2026-11-10" },
  ];
  const report = otaRevenueReport(rows, "2026-11-01", "2026-12-01");
  assert.deepEqual(report.lines.map((row) => row.id), ["b-agoda", "b-booking"]);
  assert.equal(report.lines[0]?.commission, Math.round(1_080_000 * 0.15));
  const agoda = otaRevenueReport(rows, "2026-11-01", "2026-12-01", "agoda");
  assert.deepEqual(agoda.lines.map((row) => row.source), ["agoda"]);
});

test("kỳ OTA nhận khoảng ngày và từ chối kỳ quá dài", () => {
  const range = parseOtaReportQuery({ from: "2026-11-01", to: "2026-11-15" }, "2026-11-20");
  assert.equal(range.mode, "range");
  assert.equal(range.from, "2026-11-01");
  assert.equal(range.to, "2026-11-16");
  assert.equal(range.error, "");
  const month = parseOtaReportQuery({ grain: "month", date: "2026-11-20" }, "2026-11-20");
  assert.equal(month.mode, "period");
  assert.equal(month.from, "2026-11-01");
  assert.equal(month.to, "2026-12-01");
  const long = parseOtaReportQuery({ from: "2025-01-01", to: "2026-06-01" }, "2026-11-20");
  assert.equal(long.mode, "period");
  assert.match(long.error, /366/);
});
