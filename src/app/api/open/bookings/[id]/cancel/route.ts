import { NextResponse } from "next/server";
import { limitRequest } from "@/lib/api-rate-limit";
import { getOpenBooking, openApiActor, openApiAuthorized, resolveOpenApiSecret } from "@/lib/open-api";
import { cancelBooking } from "@/lib/repos/sales/lifecycle";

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
  const body = (await request.json().catch(() => ({}))) as { sourceEmail?: unknown; sourceEmailImage?: unknown };
  try {
    await cancelBooking(openApiActor(), current.id, false, {
      sourceEmail: String(body.sourceEmail || "").slice(0, 120_000),
      sourceEmailImage: String(body.sourceEmailImage || "").slice(0, 900_000),
    });
  } catch (error) {
    return NextResponse.json({ ok: false, error: (error as Error).message || "Không huỷ được booking" }, { status: 400 });
  }
  const booking = await getOpenBooking(current.id);
  return NextResponse.json({ ok: true, booking });
}
