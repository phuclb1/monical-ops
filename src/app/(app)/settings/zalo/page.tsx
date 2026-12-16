import { redirect } from "next/navigation";
import { disconnectZaloAction, saveZaloEnabledAction, saveZaloPhoneAction } from "@/actions/zalo";
import { SettingsNav } from "@/components/settings-nav";
import { ZaloConnectButton, ZaloGroupManager, ZaloMessageManager, ZaloTestSend } from "@/components/zalo-settings";
import { PendingSubmit } from "@/components/pending-submit";
import { Card, Chip, Field, TabChip } from "@/components/ui";
import { getSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/datetime";
import { can } from "@/lib/permissions";
import { sepayWebhookUrl } from "@/lib/sepay";
import { platformOrigin } from "@/lib/site";
import { agentSeenFresh, loadZaloAgentSeen, loadZaloAgentVersion } from "@/lib/zalo-agent-jobs";
import { loadZaloPublicStatus } from "@/lib/zalo-session";
import { ZALO_GROUP_SLOTS, ZALO_MESSAGE_DEFS } from "@/lib/zalo-messages";
import { zaloOutboxCounts } from "@/lib/zalo-outbox";
import { ZALO_WIN_REQUIRED_VERSION, zaloWinVersionStatus } from "@/lib/zalo-win-version";

const SAVED: Record<string, string> = {
  phone: "Đã lưu số Zalo.",
  booking: "Đã lưu nhóm booking.",
  reception: "Đã lưu nhóm lễ tân.",
  accounting: "Đã lưu nhóm kế toán.",
  "daily-reception": "Đã lưu bản tin lễ tân.",
  "daily-breakfast": "Đã lưu báo cáo ăn sáng.",
  "booking-created": "Đã lưu tin booking mới trực tiếp.",
  "booking-created-ota": "Đã lưu tin booking mới OTA.",
  "booking-updated": "Đã lưu tin sửa booking.",
  "booking-checkin-paid": "Đã lưu tin check-in đã thu đủ.",
  "booking-cancelled": "Đã lưu tin hủy booking.",
  "money-in": "Đã lưu tin tiền về.",
  test: "Đã xếp tin vào hàng gửi. Máy Windows sẽ gửi.",
  cleared: "Đã xóa phiên Zalo.",
  on: "Đã bật gửi tin Zalo.",
  off: "Đã tắt gửi tin Zalo.",
};

const EVENT_LABEL = {
  booking_created: "khi có booking trực tiếp mới",
  booking_created_ota: "khi có booking OTA mới",
  booking_updated: "khi sửa booking",
  booking_checkin_paid: "khi khách check-in và đã thu đủ tiền",
  booking_cancelled: "khi hủy booking",
  money_in: "khi có tiền về tài khoản công ty",
} as const;

export default async function ZaloSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; tab?: string }>;
}) {
  const user = await getSession();
  if (!user) redirect("/login");
  if (!can(user.role, "manageSettings")) redirect("/settings");
  const { error, saved, tab } = await searchParams;
  const current = tab === "messages" ? "messages" : "groups";
  const [zalo, queue, agentSeen, agentVersion] = await Promise.all([
    loadZaloPublicStatus(),
    zaloOutboxCounts(),
    loadZaloAgentSeen(),
    loadZaloAgentVersion(),
  ]);
  const agentOnline = agentSeenFresh(agentSeen);
  const agentStatus = zaloWinVersionStatus(agentVersion, agentOnline);
  const webhookUrl = sepayWebhookUrl(await platformOrigin());
  const savedText = saved ? SAVED[saved] || "" : "";

  return (
    <main className="space-y-3 px-3 py-4">
      <div>
        <h1 className="text-xl font-bold">Zalo</h1>
        <p className="text-xs text-[#5c6665]">Nhóm và nội dung tin cấu hình riêng.</p>
      </div>
      <SettingsNav role={user.role} current="/settings/zalo" />
      {error ? <p className="text-sm font-medium text-[#c23b3b]">{error}</p> : null}
      {savedText ? <p className="text-sm font-medium text-[#1b7a4e]">{savedText}</p> : null}

      <Card>
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 className="font-bold">Gửi tin</h2>
          <Chip tone={zalo.enabled ? "ok" : "warn"}>{zalo.enabled ? "Đang bật" : "Đang tắt"}</Chip>
        </div>
        <form action={saveZaloEnabledAction} className="space-y-3">
          <label className="flex min-h-12 items-center gap-3 rounded-xl border border-line bg-white px-3 py-2">
            <input type="checkbox" name="enabled" defaultChecked={zalo.enabled} />
            <span className="text-sm font-semibold">Bật gửi tin Zalo</span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone={agentOnline ? "ok" : "warn"}>{agentOnline ? "online" : "offline"}</Chip>
            <Chip tone={agentStatus.tone}>{agentStatus.label}</Chip>
            {agentVersion ? <Chip tone="neutral">v{agentVersion}</Chip> : null}
          </div>
          <p className="text-xs leading-5 text-[#5c6665]">
            Tắt thì không xếp tin mới. QR, tải nhóm và gửi tin chạy trên máy local qua hàng đợi D1, không chạy zca-js trên Cloudflare.
            {` ${agentStatus.detail}`}
            {` Yêu cầu zalo-win ≥ ${ZALO_WIN_REQUIRED_VERSION}.`}
            {agentSeen ? ` Lần poll gần nhất: ${formatDateTime(agentSeen)}.` : ""}
            {queue.pending ? ` Đang chờ gửi: ${queue.pending}.` : ""}
            {queue.failed ? ` Lỗi: ${queue.failed}.` : ""}
          </p>
          <PendingSubmit pendingLabel="Đang lưu...">Lưu</PendingSubmit>
        </form>
      </Card>

      <Card>
        <h2 className="mb-2 font-bold">Số gửi tin</h2>
        <form action={saveZaloPhoneAction} className="space-y-3">
          <Field label="Số Zalo của khách sạn">
            <input name="phone" defaultValue={zalo.phone} placeholder="0901234567" autoComplete="off" inputMode="tel" />
          </Field>
          <p className="text-xs leading-5 text-[#5c6665]">Đổi số sẽ xóa phiên đang lưu. Quét mã bằng Zalo của đúng số này.</p>
          <PendingSubmit pendingLabel="Đang lưu...">Lưu số</PendingSubmit>
        </form>
      </Card>

      <Card>
        <h2 className="mb-2 font-bold">Phiên đăng nhập</h2>
        {zalo.connected ? (
          <div className="mb-3 space-y-1 text-sm">
            <p>Đã lưu{zalo.accountName ? `: ${zalo.accountName}` : ""}{zalo.accountPhone ? ` · ${zalo.accountPhone}` : ""}.</p>
            <p>Ghi cookie lần cuối: {formatDateTime(zalo.savedAt)}.</p>
            <p>Cookie mã hóa còn tới {formatDateTime(zalo.encryptUntil)}. Cookie đăng nhập còn tới {formatDateTime(zalo.loginUntil)}.</p>
            <p className="text-xs leading-5 text-[#5c6665]">
              Máy local giữ phiên zca-js và đẩy cookie mới lên Ops. Cookie mã hóa khoảng 7 ngày nếu không dùng. Cookie đăng nhập khoảng 1 năm. Mở Zalo Web trên cùng số này làm phiên đã lưu hết hiệu lực.
            </p>
          </div>
        ) : (
          <p className="mb-3 text-sm text-[#5c6665]">Chưa có phiên. Bật agent Zalo trên Mac, lưu số, rồi quét mã QR.</p>
        )}
        {zalo.phone ? <ZaloConnectButton /> : <p className="text-sm">Lưu số Zalo trước khi kết nối.</p>}
        {zalo.connected ? (
          <form action={disconnectZaloAction} className="mt-3">
            <PendingSubmit variant="ghost" pendingLabel="Đang xóa...">
              Xóa phiên đã lưu
            </PendingSubmit>
          </form>
        ) : null}
      </Card>

      <Card>
        <h2 className="mb-2 font-bold">Webhook tiền vào</h2>
        <p className="mb-3 text-xs leading-5 text-[#5c6665]">
          Dán URL này vào SePay. Có tiền vào thì tin gửi vào nhóm đã chọn ở tin Tiền về.
        </p>
        <Field label="URL webhook">
          <input readOnly value={webhookUrl} />
        </Field>
      </Card>

      <div className="tab-scroller -mx-3 px-3 pb-1">
        <TabChip href="/settings/zalo?tab=groups" active={current === "groups"}>
          Nhóm
        </TabChip>
        <TabChip href="/settings/zalo?tab=messages" active={current === "messages"}>
          Tin
        </TabChip>
      </div>

      {current === "groups" ? (
        <Card>
          <h2 className="mb-2 font-bold">Nhóm Zalo</h2>
          <p className="mb-3 text-xs leading-5 text-[#5c6665]">Chọn nhóm lễ tân, nhóm booking và nhóm kế toán trên Zalo. Tin sẽ gửi vào nhóm được gán ở tab Tin.</p>
          <ZaloGroupManager
            connected={zalo.connected}
            groups={ZALO_GROUP_SLOTS.map((slot) => {
              const savedGroup = zalo.groups.find((item) => item.slot === slot.slot);
              return {
                slot: slot.slot,
                label: slot.label,
                groupId: savedGroup?.groupId || "",
                groupName: savedGroup?.groupName || "",
              };
            })}
          />
        </Card>
      ) : (
        <Card>
          <h2 className="mb-2 font-bold">Tin nhắn</h2>
          <p className="mb-3 text-xs leading-5 text-[#5c6665]">
            Bản tin lễ tân và báo cáo ăn sáng gửi mỗi ngày vào giờ đã chọn, giờ Việt Nam. Ăn sáng mặc định 05:00. Tin booking gửi vào nhóm booking. Tin tiền về gửi vào một nhóm đã chọn, khi SePay báo có tiền vào.
          </p>
          <ZaloMessageManager
            messages={zalo.messages.map((message) => {
              const def = ZALO_MESSAGE_DEFS.find((item) => item.id === message.id);
              return {
                id: message.id,
                name: message.name,
                kind: message.kind,
                eventLabel: message.event ? EVENT_LABEL[message.event] : "",
                enabled: message.enabled,
                group: message.group,
                time: message.time,
                template: message.template,
                fields: def?.fields || "",
              };
            })}
          />
        </Card>
      )}

      <Card>
        <h2 className="mb-2 font-bold">Gửi thử</h2>
        <p className="mb-3 text-xs leading-5 text-[#5c6665]">Tin thử đi vào nhóm thật.</p>
        <ZaloTestSend
          connected={zalo.connected}
          groups={ZALO_GROUP_SLOTS.map((slot) => {
            const savedGroup = zalo.groups.find((item) => item.slot === slot.slot);
            return {
              slot: slot.slot,
              label: slot.label,
              groupId: savedGroup?.groupId || "",
              groupName: savedGroup?.groupName || "",
            };
          })}
        />
      </Card>
    </main>
  );
}
