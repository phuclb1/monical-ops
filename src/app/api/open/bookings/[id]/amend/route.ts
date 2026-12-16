import { NextResponse } from "next/server";
import { limitRequest } from "@/lib/api-rate-limit";
import { applyOpenBookingAmend, getOpenBooking, openApiAuthorized, parseOpenBookingAmend, resolveOpenApiSecret } from "@/lib/open-api";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const limited = limitRequest(request, "open-api", 90, 60_000);
  if (limited) return limited;
  if (!(await resolveOpenApiSecret()) && process.env.NODE_ENV === "production") {
    return NextResponse.json({ ok: false, error: "Chưa tạo token Open API trong Cài đặt" }, { status: 503 });
  }
  if (!(await openApiAuthorized(request))) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const current = await getOpenBooking(id);
  if (!current) return NextResponse.json({ ok: false, error: "Không tìm thấy booking" }, { status: 404 });
  try {
    const draft = parseOpenBookingAmend(await request.json().catch(() => ({})));
    const booking = await applyOpenBookingAmend(current.id, draft);
    return NextResponse.json({ ok: true, booking });
  } catch (error) {
    return NextResponse.json({ ok: false, error: (error as Error).message || "Không sửa được booking" }, { status: 400 });
  }
}
