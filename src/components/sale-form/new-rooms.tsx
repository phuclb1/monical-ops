"use client";

import { Field } from "@/components/ui";
import { formatDayMonth } from "@/lib/datetime";
import { formatVnd, isHolidayNight, nightsBetween } from "@/lib/sales";
import { CountSelect } from "./count-select";
import { RoomDiscountFields } from "./discount";
import { emptyDiscount, type DiscountState, type Room, type StayDates } from "./shared";

export function SaleFormRooms(props: {
  allowMultiple?: boolean;
  hidePicker?: boolean;
  openRooms: Room[];
  query: string;
  setQuery: (value: string) => void;
  typeGroups: { type: string; rooms: Room[] }[];
  roomIds: string[];
  toggleRoom: (id: string) => void;
  selectedRooms: Room[];
  setRoomIds: (value: string[] | ((prev: string[]) => string[])) => void;
  sharedStay: StayDates;
  setStay: (roomId: string, patch: Partial<StayDates>) => void;
  catalogFor: (roomId: string, date: string) => number;
  setRoomRate: (roomId: string, value: string) => void;
  dates: Record<string, StayDates>;
  breakfast: Record<string, boolean>;
  setBreakfast: (value: Record<string, boolean> | ((prev: Record<string, boolean>) => Record<string, boolean>)) => void;
  rates: Record<string, string>;
  ota?: boolean;
  otaRates?: Record<string, number>;
  discounts: Record<string, DiscountState>;
  setDiscounts: (value: Record<string, DiscountState> | ((prev: Record<string, DiscountState>) => Record<string, DiscountState>)) => void;
  typeByName: Record<string, { weekendRate?: number }>;
  capOf: (room: Room) => number;
  adultsOf: (room: Room) => number;
  childrenOf: (room: Room) => number;
  setRoomAdults: (value: Record<string, string> | ((prev: Record<string, string>) => Record<string, string>)) => void;
  setRoomChildren: (value: Record<string, string> | ((prev: Record<string, string>) => Record<string, string>)) => void;
}) {
  const {
    allowMultiple,
    hidePicker,
    openRooms,
    query,
    setQuery,
    typeGroups,
    roomIds,
    toggleRoom,
    selectedRooms,
    setRoomIds,
    sharedStay,
    setStay,
    catalogFor,
    setRoomRate,
    dates,
    breakfast,
    setBreakfast,
    rates,
    ota,
    otaRates = {},
    discounts,
    setDiscounts,
    typeByName,
    capOf,
    adultsOf,
    childrenOf,
    setRoomAdults,
    setRoomChildren,
  } = props;
  return (
    <>
      {allowMultiple && !hidePicker ? (
        <div>
          <p className="mb-1.5 text-xs font-semibold text-[#5c6665]">
            Phòng trống · {openRooms.length} phòng
          </p>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Tìm hạng / số phòng" />
          <div className="mt-2 max-h-72 space-y-3 overflow-y-auto rounded-xl border border-line p-2 md:max-h-56">
            {typeGroups.length ? (
              typeGroups.map((group) => (
                <div key={group.type}>
                  <p className="px-1 py-1 text-[11px] font-bold uppercase tracking-wide text-[#8a7a72]">{group.type}</p>
                  <div className="grid grid-cols-2 gap-1 md:grid-cols-4 lg:grid-cols-5">
                    {group.rooms.map((room) => (
                      <label key={room.id} className="min-h-11 gap-2 rounded-lg px-2 py-1">
                        <input type="checkbox" name="roomId" value={room.id} checked={roomIds.includes(room.id)} onChange={() => toggleRoom(room.id)} />
                        <span className="text-sm font-semibold">P.{room.number}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <p className="px-1 py-2 text-sm text-[#5c6665]">Không còn phòng trống cho ngày này.</p>
            )}
          </div>
          {roomIds.length ? (
            <p className="mt-1 text-xs text-[#5c6665]">
              Đã chọn {roomIds.length} phòng
              {selectedRooms.length ? `: ${[...new Set(selectedRooms.map((room) => room.type))].join(", ")}` : ""}
            </p>
          ) : (
            <p className="mt-1 text-xs text-[#c23b3b]">Chọn ít nhất một phòng</p>
          )}
        </div>
      ) : hidePicker ? null : (
        <Field label="Phòng trống">
          <select
            name="roomId"
            required
            value={roomIds[0] || ""}
            onChange={(e) => {
              const next = e.target.value;
              setRoomIds(next ? [next] : []);
              if (!next) return;
              setStay(next, sharedStay);
              const value = catalogFor(next, sharedStay.checkIn);
              if (value) setRoomRate(next, String(value));
            }}
          >
            <option value="">Chọn phòng</option>
            {typeGroups.map((group) => (
              <optgroup key={group.type} label={group.type}>
                {group.rooms.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.type} · P.{room.number}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </Field>
      )}

      {selectedRooms.length ? (
        <div className={`sale-rooms space-y-2 ${ota ? "is-ota" : ""}`}>
          <p className="text-xs font-semibold text-[#5c6665] md:hidden">Thông tin phòng</p>
          {ota ? <p className="text-xs text-[#5c6665]">Chọn phòng. Tiền lấy từ tổng bill, không nhập giá phòng.</p> : null}
          <div className="sale-rooms-head">
            <span>Phòng</span>
            <span>Ngày</span>
            {ota ? null : (
              <>
                <span>Giá / đêm</span>
                <span>Chiết khấu</span>
              </>
            )}
          </div>
          {selectedRooms.map((room) => {
            const stay = dates[room.id] || sharedStay;
            const eats = breakfast[room.id] !== false;
            const cap = capOf(room);
            const adults = adultsOf(room);
            const children = childrenOf(room);
            const catalog = catalogFor(room.id, stay.checkIn);
            const peakRate = isHolidayNight(stay.checkIn) && Boolean(typeByName[room.type]?.weekendRate);
            return (
              <div key={room.id} className="sale-room rounded-xl border border-line p-3">
                <p className="font-bold">
                  {room.type}
                  <span className="ml-2 text-xs font-semibold text-[#8a7a72]">P.{room.number}</span>
                </p>
                {allowMultiple ? (
                  <div className="sale-room-dates">
                    <input type="hidden" name="roomId" value={room.id} />
                    <input type="hidden" name={`checkIn-${room.id}`} value={stay.checkIn} />
                    <input type="hidden" name={`checkOut-${room.id}`} value={stay.checkOut} />
                    <p className="text-sm font-semibold">
                      {formatDayMonth(stay.checkIn)} → {formatDayMonth(stay.checkOut)}
                    </p>
                    <p className="text-xs text-[#5c6665]">{Math.max(0, nightsBetween(stay.checkIn, stay.checkOut))} đêm</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Nhận">
                      <input
                        name={`checkIn-${room.id}`}
                        type="date"
                        required
                        value={stay.checkIn}
                        onChange={(e) => {
                          const next = e.target.value;
                          setStay(room.id, { checkIn: next });
                          const value = catalogFor(room.id, next);
                          if (value) setRoomRate(room.id, String(value));
                        }}
                      />
                    </Field>
                    <Field label="Trả">
                      <input
                        name={`checkOut-${room.id}`}
                        type="date"
                        required
                        value={stay.checkOut}
                        onChange={(e) => setStay(room.id, { checkOut: e.target.value })}
                      />
                    </Field>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Người lớn">
                    <CountSelect
                      name={`adults-${room.id}`}
                      value={adults}
                      min={1}
                      max={cap}
                      onChange={(next) => setRoomAdults((prev) => ({ ...prev, [room.id]: String(next) }))}
                    />
                  </Field>
                  <Field label="Trẻ em">
                    <CountSelect
                      name={`children-${room.id}`}
                      value={children}
                      min={0}
                      max={Math.max(8, children)}
                      onChange={(next) => setRoomChildren((prev) => ({ ...prev, [room.id]: String(next) }))}
                    />
                  </Field>
                </div>
                <p className="text-xs text-[#5c6665]">Hạng {room.type} tối đa {cap} NL. Chỉ giảm được, không tăng.</p>
                <label className="sale-room-bf flex items-center gap-2">
                  <input type="hidden" name={`breakfast-${room.id}`} value="0" />
                  <input
                    type="checkbox"
                    name={`breakfast-${room.id}`}
                    value="1"
                    checked={eats}
                    onChange={(e) => setBreakfast((prev) => ({ ...prev, [room.id]: e.target.checked }))}
                  />
                  <span>Ăn sáng</span>
                </label>
                {ota ? (
                  <input type="hidden" name={`rate-${room.id}`} value={String(otaRates[room.id] || 0)} />
                ) : (
                  <>
                    <div className="sale-room-rate">
                      <Field label="Giá / đêm (₫)">
                        <input
                          name={`rate-${room.id}`}
                          inputMode="numeric"
                          value={rates[room.id] || ""}
                          onChange={(e) => setRoomRate(room.id, e.target.value)}
                          placeholder="800000"
                        />
                      </Field>
                      {catalog ? (
                        <p className="sale-room-hint text-xs text-[#5c6665]">
                          Giá bảng {peakRate ? "lễ tết" : "ngày thường"}: {formatVnd(catalog)}
                        </p>
                      ) : (
                        <p className="sale-room-hint text-xs text-[#5c6665]">Chưa có giá bảng — nhập giá bán.</p>
                      )}
                    </div>
                    <RoomDiscountFields
                      namePrefix={room.id}
                      discount={discounts[room.id] || emptyDiscount()}
                      onChange={(next) => setDiscounts((prev) => ({ ...prev, [room.id]: next }))}
                    />
                  </>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </>
  );
}
