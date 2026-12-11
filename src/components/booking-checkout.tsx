"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { checkoutBookingRoomAction } from "@/actions/sales";
import { PendingSubmit } from "@/components/pending-submit";
import { Btn } from "@/components/ui";
import { formatDateNumeric } from "@/lib/datetime";
import { formatVnd } from "@/lib/sales";

export function BookingCheckoutButton({
  bookingId,
  saleId,
  due,
  today,
  checkOut,
  roomNumber,
}: {
  bookingId: string;
  saleId: string;
  due: number;
  today: string;
  checkOut: string;
  roomNumber?: string | null;
}) {
  const unpaid = due > 0;
  const early = !unpaid && Boolean(today && checkOut && today < checkOut);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!unpaid && !early) {
    return (
      <form action={checkoutBookingRoomAction}>
        <input type="hidden" name="bookingId" value={bookingId} />
        <input type="hidden" name="id" value={saleId} />
        <PendingSubmit variant="gold" pendingLabel="Đang trả phòng...">
          Check out
        </PendingSubmit>
      </form>
    );
  }

  return (
    <>
      <Btn type="button" variant="gold" onClick={() => setOpen(true)}>
        Check out
      </Btn>
      {open
        ? createPortal(
            <div
              className="fixed inset-0 z-[80] grid place-items-center bg-[rgb(43_24_24_/_35%)] p-4"
              role="dialog"
              aria-modal="true"
              aria-labelledby={unpaid ? "checkout-unpaid-title" : "checkout-early-title"}
              onClick={() => setOpen(false)}
            >
              <div className="card w-full max-w-sm p-4" onClick={(event) => event.stopPropagation()}>
                {unpaid ? (
                  <>
                    <h2 id="checkout-unpaid-title" className="font-bold">
                      Chưa thu đủ tiền
                    </h2>
                    <p className="mt-2 text-sm">
                      Còn phải thu {formatVnd(due)}. Thu đủ ở phần Thanh toán rồi mới được check out.
                    </p>
                    <div className="mt-4">
                      <Btn type="button" className="w-full" onClick={() => setOpen(false)}>
                        Đóng để thu tiền
                      </Btn>
                    </div>
                  </>
                ) : (
                  <>
                    <h2 id="checkout-early-title" className="font-bold">
                      Xác nhận trả phòng sớm
                    </h2>
                    <p className="mt-2 text-sm">
                      {roomNumber ? `P.${roomNumber}` : "Phòng này"} có lịch trả ngày {formatDateNumeric(checkOut)}, nhưng hôm nay là {formatDateNumeric(today)}. Ngày trả phòng sẽ được cập nhật thành {formatDateNumeric(today)}.
                    </p>
                    <div className="mt-4 flex gap-2">
                      <Btn type="button" variant="ghost" className="flex-1" onClick={() => setOpen(false)}>
                        Hủy
                      </Btn>
                      <form action={checkoutBookingRoomAction} className="flex-1">
                        <input type="hidden" name="bookingId" value={bookingId} />
                        <input type="hidden" name="id" value={saleId} />
                        <PendingSubmit variant="gold" className="w-full" pendingLabel="Đang trả phòng...">
                          Xác nhận check out
                        </PendingSubmit>
                      </form>
                    </div>
                  </>
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
