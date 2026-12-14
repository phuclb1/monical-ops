"use client";

import { settleOtaDebtAction } from "@/actions/sales";
import { PendingSubmit } from "@/components/pending-submit";
import { Btn } from "@/components/ui";
import { formatVnd } from "@/lib/sales";

export function OtaSettleListButton({
  bookingId,
  amount,
  settled,
  canSettle,
  back,
}: {
  bookingId: string;
  amount: number;
  settled: boolean;
  canSettle: boolean;
  back: string;
}) {
  if (settled) {
    return (
      <Btn type="button" variant="ghost" className="w-full" disabled>
        Đã nhận công nợ OTA
      </Btn>
    );
  }
  if (!canSettle || amount <= 0) return null;
  return (
    <form action={settleOtaDebtAction} className="w-full" onClick={(event) => event.stopPropagation()}>
      <input type="hidden" name="bookingId" value={bookingId} />
      <input type="hidden" name="back" value={back} />
      <PendingSubmit className="w-full" pendingLabel="Đang xác nhận...">
        Xác nhận đã nhận công nợ OTA · {formatVnd(amount)}
      </PendingSubmit>
    </form>
  );
}
