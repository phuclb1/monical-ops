"use client";

import { settleOtaDebtAction } from "@/actions/sales";
import { PendingSubmit } from "@/components/pending-submit";
import { Btn } from "@/components/ui";
import { formatVnd } from "@/lib/sales";

const compact = "min-h-8 w-auto rounded-lg px-2.5 text-xs";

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
      <Btn type="button" variant="ghost" className={compact} disabled>
        Đã nhận
      </Btn>
    );
  }
  if (!canSettle || amount <= 0) return null;
  return (
    <form action={settleOtaDebtAction} className="inline-flex" onClick={(event) => event.stopPropagation()}>
      <input type="hidden" name="bookingId" value={bookingId} />
      <input type="hidden" name="back" value={back} />
      <PendingSubmit className={compact} pendingLabel="...">
        Xác nhận · {formatVnd(amount)}
      </PendingSubmit>
    </form>
  );
}
