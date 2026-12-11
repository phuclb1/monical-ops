"use client";

import { useState } from "react";
import { addDaysVN } from "@/lib/datetime";

export function AvailabilitySearchForm({
  today,
  initialCheckIn,
  initialCheckOut,
  selectedType,
  types,
}: {
  today: string;
  initialCheckIn: string;
  initialCheckOut: string;
  selectedType: string;
  types: { name: string }[];
}) {
  const [checkIn, setCheckIn] = useState(initialCheckIn);
  const [checkOut, setCheckOut] = useState(initialCheckOut);
  const minCheckOut = addDaysVN(checkIn || today, 1);

  return (
    <form method="get" action="/kiem-tra-phong" className="card mt-4 space-y-3 p-3.5 sm:p-4">
      <div className="grid grid-cols-2 gap-2.5">
        <label className="min-w-0">
          <span className="mb-1 block text-xs font-semibold text-[#5c6665]">Ngày nhận</span>
          <input
            name="checkIn"
            type="date"
            min={today}
            required
            value={checkIn}
            onChange={(e) => {
              const next = e.target.value;
              setCheckIn(next);
              if (next) setCheckOut(addDaysVN(next, 1));
            }}
          />
        </label>
        <label className="min-w-0">
          <span className="mb-1 block text-xs font-semibold text-[#5c6665]">Ngày trả</span>
          <input
            name="checkOut"
            type="date"
            min={minCheckOut}
            required
            value={checkOut}
            onChange={(e) => setCheckOut(e.target.value)}
          />
        </label>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="min-w-0">
          <span className="mb-1 block text-xs font-semibold text-[#5c6665]">Hạng phòng</span>
          <select name="roomType" defaultValue={selectedType}>
            <option value="">Tất cả hạng phòng</option>
            {types.map((type) => (
              <option key={type.name} value={type.name}>
                {type.name}
              </option>
            ))}
          </select>
        </label>
        <button className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-burgundy px-5 text-sm font-semibold text-white sm:w-auto">
          Kiểm tra
        </button>
      </div>
    </form>
  );
}
