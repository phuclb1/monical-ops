import { SALE_SOURCE_LABEL, SALE_STATUS_LABEL } from "./constants";
import { formatDateNumeric } from "./datetime";
import { CASH_FLOW_KIND_LABEL, type OtaRevenueLine } from "./sales-report";
import type { SaleSource, SaleStatus } from "./types";
import { workbookXlsxSheets } from "./xlsx";

const HEADERS = [
  "Tên khách",
  "Mã",
  "Nguồn",
  "Phòng",
  "Ngày nhận",
  "Ngày trả",
  "Đêm",
  "Tổng gồm VAT",
  "Hoa hồng sàn",
  "OTA net",
  "Phải thu OTA",
  "Khách còn nợ",
  "Hình thức",
  "Trạng thái",
] as const;

const MONEY_COLUMNS = [6, 7, 8, 9, 10, 11];

export function otaRevenueXlsx(lines: OtaRevenueLine[]) {
  const totals = lines.reduce(
    (sum, row) => {
      sum.nights += row.nights;
      sum.gross += row.gross;
      sum.commission += row.commission;
      sum.net += row.net;
      sum.receivable += row.receivable;
      sum.guestDue += row.guestDue;
      return sum;
    },
    { nights: 0, gross: 0, commission: 0, net: 0, receivable: 0, guestDue: 0 },
  );
  const rows: (string | number)[][] = [
    [...HEADERS],
    ...lines.map((row) => [
      row.guestName,
      row.code,
      SALE_SOURCE_LABEL[row.source as SaleSource] || row.source,
      row.roomLabel,
      formatDateNumeric(row.checkIn),
      formatDateNumeric(row.checkOut),
      row.nights,
      row.gross,
      row.commission,
      row.net,
      row.receivable,
      row.guestDue,
      CASH_FLOW_KIND_LABEL[row.kind],
      SALE_STATUS_LABEL[row.status as SaleStatus] || row.status,
    ]),
    [
      "Tổng",
      "",
      "",
      "",
      "",
      "",
      totals.nights,
      totals.gross,
      totals.commission,
      totals.net,
      totals.receivable,
      totals.guestDue,
      "",
      `${lines.length} booking`,
    ],
  ];
  return workbookXlsxSheets([{ name: "Doanh thu OTA", rows, numericColumns: MONEY_COLUMNS }]);
}
