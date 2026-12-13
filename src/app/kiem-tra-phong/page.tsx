import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { Chip } from "@/components/ui";
import { roomTypeAvailability } from "@/components/sale-form/shared";
import { HOTEL_ADDRESS, HOTEL_NAME, HOTEL_PHONE } from "@/lib/constants";
import { addDaysVN, datesUntil, formatDateLong, todayVN } from "@/lib/datetime";
import { listRoomBusyRanges, listRooms, listRoomTypes } from "@/lib/repos";
import { catalogRate, formatVnd } from "@/lib/sales";
import { AvailabilitySearchForm } from "./search-form";

export const dynamic = "force-dynamic";

const MAX_NIGHTS = 62;

export const metadata: Metadata = {
  title: `Kiểm tra phòng trống | ${HOTEL_NAME}`,
  description: `Kiểm tra nhanh hạng phòng còn trống theo ngày tại ${HOTEL_NAME}.`,
  robots: { index: false, follow: false },
};

function validDate(value?: string) {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

export default async function PublicRoomAvailabilityPage({
  searchParams,
}: {
  searchParams: Promise<{ checkIn?: string; checkOut?: string; roomType?: string }>;
}) {
  const params = await searchParams;
  const today = todayVN();
  const checkIn = validDate(params.checkIn) && params.checkIn! >= today ? params.checkIn! : today;
  const checkOut = validDate(params.checkOut) && params.checkOut! > checkIn ? params.checkOut! : addDaysVN(checkIn, 1);
  const tooLong = datesUntil(checkIn, checkOut).length > MAX_NIGHTS;
  const [rooms, types, busy] = await Promise.all([listRooms(), listRoomTypes(), listRoomBusyRanges()]);
  const typeByName = Object.fromEntries(types.map((type) => [type.name, type]));
  const selectedType = types.some((type) => type.name === params.roomType) ? params.roomType! : "";
  const visibleRooms = selectedType ? rooms.filter((room) => room.type === selectedType) : rooms;
  const typeRows = tooLong ? [] : roomTypeAvailability(visibleRooms, types, checkIn, checkOut, busy);
  const availableTypeRows = typeRows.filter((row) => row.available > 0);
  const availableTypes = availableTypeRows.length;
  const totalAvailableRooms = availableTypeRows.reduce((sum, row) => sum + row.available, 0);
  const phoneHref = `tel:${HOTEL_PHONE.replace(/\D/g, "")}`;

  return (
    <div className="min-h-dvh bg-sand">
      <header className="border-b border-line bg-[#fff8ee]/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-3 py-2.5 sm:px-4">
          <Link href="/kiem-tra-phong" className="flex min-h-11 min-w-0 items-center gap-2.5">
            <div className="h-11 w-[34px] shrink-0 overflow-hidden rounded-lg bg-burgundy">
              <Logo priority className="h-full w-full object-cover object-[center_8%]" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-[11px] font-bold uppercase tracking-[0.14em] text-burgundy">{HOTEL_NAME}</p>
              <p className="truncate text-sm font-semibold">Kiểm tra phòng trống</p>
            </div>
          </Link>
          <Link href="/login" className="text-sm font-semibold text-burgundy">
            Đăng nhập
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-3 py-4 pb-16 sm:px-4 md:py-8">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-burgundy">Kiểm tra nhanh</p>
          <h1 className="mt-1 text-2xl font-bold leading-tight">Phòng trống theo ngày</h1>
        </div>

        <AvailabilitySearchForm
          today={today}
          initialCheckIn={checkIn}
          initialCheckOut={checkOut}
          selectedType={selectedType}
          types={types}
        />

        {tooLong ? (
          <p className="mt-4 text-sm font-semibold text-[#c23b3b]">Chỉ xem tối đa {MAX_NIGHTS} đêm.</p>
        ) : (
          <section className="mt-4" aria-labelledby="availability-result-title">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 id="availability-result-title" className="text-base font-bold">
                  Hạng phòng còn trống
                </h2>
                <p className="text-xs text-[#5c6665]">
                  {formatDateLong(checkIn)} → {formatDateLong(checkOut)}
                </p>
              </div>
              <Chip tone={availableTypes > 0 ? "ok" : "danger"}>
                {availableTypes > 0 ? `${totalAvailableRooms} phòng · ${availableTypes} hạng` : "Hết phòng"}
              </Chip>
            </div>

            {availableTypeRows.length ? (
              <div className="mt-3 space-y-2">
                {availableTypeRows.map((typeRow) => {
                  const roomType = typeByName[typeRow.type];
                  const listedRate = catalogRate(roomType, checkIn);
                  const adults = roomType?.adults || 0;
                  return (
                    <div
                      key={typeRow.type}
                      className="card flex items-center justify-between gap-3 p-3.5"
                    >
                      <div className="min-w-0">
                        <p className="flex min-w-0 items-baseline gap-1.5 text-sm font-bold">
                          <span className="truncate">{typeRow.type}</span>
                          {adults > 0 ? (
                            <span className="shrink-0 font-semibold text-[#5c6665]">· {adults} NL</span>
                          ) : null}
                        </p>
                        <p className="mt-0.5 text-xs font-semibold text-[#1b7a4e]">
                          Còn {typeRow.available} phòng
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-[11px] font-medium text-[#5c6665]">Giá niêm yết</p>
                        <p className="text-sm font-bold text-burgundy">
                          {listedRate ? `${formatVnd(listedRate)}/đêm` : "—"}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="card mt-3 p-4 text-sm text-[#5c6665]">
                Không còn phòng trống trong khoảng ngày đã chọn.
              </div>
            )}
          </section>
        )}

        <aside className="card mt-4 p-3.5 sm:p-4">
          <p className="text-sm font-bold">Liên hệ lễ tân để giữ phòng</p>
          <p className="mt-1 text-xs leading-5 text-[#5c4a46]">
            Tình trạng trên là dữ liệu tham khảo tại thời điểm kiểm tra. Lễ tân sẽ xác nhận lại trước khi đặt phòng.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <a href={phoneHref} className="inline-flex min-h-10 items-center rounded-xl bg-burgundy px-4 text-sm font-semibold text-white">
              Gọi {HOTEL_PHONE}
            </a>
            <span className="text-xs text-[#5c4a46]">{HOTEL_ADDRESS}</span>
          </div>
        </aside>
      </main>
    </div>
  );
}
