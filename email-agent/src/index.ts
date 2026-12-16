import { Agent, routeAgentEmail } from "agents";
import { createAddressBasedEmailResolver, type AgentEmail } from "agents/email";
import PostalMime from "postal-mime";
import {
  amendChanges,
  amendOpsBooking,
  amendText,
  askText,
  bookingParseLog,
  canCancelOps,
  cancelOpsBooking,
  cancelText,
  captureSourceEmail,
  createOpsBooking,
  createdText,
  draftRoomNumbers,
  existingOpsBooking,
  catalogTypeFor,
  extractBooking,
  extractBookingWithModel,
  isAgodaMail,
  isBookingChange,
  isBookingMail,
  isCancelBooking,
  isNewBooking,
  loadOpsBooking,
  offerRoomsText,
  pickedText,
  replyAction,
  roomCatalog,
  roomsNeeded,
  sortRoomsLowToHigh,
  suggestRoomsForDraft,
  suggestText,
  unmappedRoomTypeText,
  websiteDraft,
  type BookingDraft,
} from "./booking";
import {
  classifyDeskAsk,
  deskButtonIntent,
  deskHelp,
  deskMenu,
  deskQueryDate,
  formatDesk,
  loadDesk,
  parseDeskAsk,
  setDeskCommands,
  shouldOfferDeskHelp,
  todayInVietnam,
  type DeskIntent,
} from "./desk";
import {
  answerCallback,
  deleteTelegram,
  deskChatIds,
  forwardMessage,
  gmailForwardConfirmMessage,
  isGmailForwardConfirm,
  isStartCommand,
  isStopCommand,
  normalizeTelegramUsername,
  plainText,
  sameSecret,
  sendTelegram,
} from "./telegram";
import { screenshotEmailHtml } from "./screenshot";
import { parseWebsiteBooking, websiteAuthorized, websiteCors, type WebsiteBookingInput } from "./website";

type ChatRow = { chat_id: string };
type UserRow = { username: string; chat_id: string };
type CopyRow = { chat_id: string; message_id: number };
type DraftRow = { id: string; chat_id: string; status: string; payload: string };

const STARTED = "Đã bật thông báo. Booking gửi cùng lúc cho @xxxlevn và @monical48. Ai bấm trước thì tin bên kia bị xoá.\n\nHỏi số liệu như chat: /list, khách chưa check out, doanh thu tháng này. /help để xem thêm.";

function foldStart(text: string) {
  return /^start(?:@\w+)?$/i.test(text.trim());
}

type TelegramUser = { username?: string };
type TelegramUpdate = {
  message?: { text?: string; chat?: { id?: number }; from?: TelegramUser };
  callback_query?: {
    id?: string;
    data?: string;
    from?: TelegramUser;
    message?: { message_id?: number; chat?: { id?: number } };
  };
};

export class EmailAgent extends Agent<Env> {
  async onEmail(email: AgentEmail) {
    const parsed = await PostalMime.parse(await email.getRaw());
    const subject = parsed.subject ?? "";
    const text = plainText(parsed.text, parsed.html);
    const html = parsed.html || "";
    const mail = { subject, text };
    const kind = !isAgodaMail(mail)
      ? "skip"
      : isCancelBooking(mail)
        ? "cancel"
        : isBookingChange(mail)
          ? "amend"
          : isNewBooking(mail)
            ? "new"
            : "skip";
    console.log(JSON.stringify({ from: email.from, to: email.to, subject, kind }));
    if (isGmailForwardConfirm({ from: email.from, to: email.to, subject, text })) {
      if (!this.env.TELEGRAM_BOT_TOKEN || !this.deskChatIds().length) {
        console.log(JSON.stringify({ gmailForwardConfirm: true, text: text.slice(0, 2000) }));
        return;
      }
      await this.fanout(gmailForwardConfirmMessage({ from: email.from, to: email.to, subject, text }));
      return;
    }
    if (!isBookingMail(mail)) return;
    if (!this.env.TELEGRAM_BOT_TOKEN || !this.deskChatIds().length) {
      console.log("telegram: chưa có chat.");
      return;
    }
    if (kind === "cancel") {
      const extracted = extractBooking(mail);
      if (!extracted) return;
      const draft = this.env.OPENAI_API_KEY
        ? await extractBookingWithModel(mail, this.env.OPENAI_API_KEY, extracted).catch((error) => {
            console.log(JSON.stringify({ model: "gpt-6-luna", ok: false, error: error instanceof Error ? error.message : "throw" }));
            return extracted;
          })
        : extracted;
      if (!draft) return;
      await this.attachSourceEmail(draft, email, subject, text, html);
      console.log(
        JSON.stringify({
          ...bookingParseLog("cancel", draft),
          sourceEmailChars: draft.sourceEmail.length,
          sourceEmailImageChars: draft.sourceEmailImage.length,
        }),
      );
      const ops = await existingOpsBooking(this.env.OPS_OPEN_API_TOKEN || "", draft.pmsCode);
      if (ops) this.saveCancelEmail(ops.id, draft);
      const buttons = ops && canCancelOps(draft) ? [[{ text: "Xác nhận huỷ", data: `x:${ops.id}` }]] : [];
      await this.fanout(cancelText(draft, ops), buttons);
      return;
    }
    if (kind === "amend") {
      const extracted = extractBooking(mail);
      if (!extracted) return;
      const draft = this.env.OPENAI_API_KEY
        ? await extractBookingWithModel(mail, this.env.OPENAI_API_KEY, extracted).catch((error) => {
            console.log(JSON.stringify({ model: "gpt-6-luna", ok: false, error: error instanceof Error ? error.message : "throw" }));
            return extracted;
          })
        : extracted;
      if (!draft) return;
      console.log(JSON.stringify({ kind: "amend", pmsCode: draft.pmsCode, guestName: draft.guestName, checkIn: draft.checkIn, checkOut: draft.checkOut }));
      const token = this.env.OPS_OPEN_API_TOKEN || "";
      const ops = await loadOpsBooking(token, draft.pmsCode);
      let opsType = "";
      if (ops && draft.checkIn && draft.checkOut) {
        const catalog = await roomCatalog(token, draft.checkIn, draft.checkOut);
        opsType = catalogTypeFor(draft.roomType, catalog.types)?.type || "";
      }
      const changes = ops ? amendChanges(ops, draft, opsType) : [];
      if (ops && changes.length) this.saveAmend(ops.id, draft, opsType);
      const buttons = ops && changes.length ? [[{ text: "Xác nhận sửa", data: `e:${ops.id}` }]] : [];
      await this.fanout(amendText(draft, ops, changes), buttons);
      return;
    }
    const extracted = extractBooking(mail);
    const draft = this.env.OPENAI_API_KEY
      ? await extractBookingWithModel(mail, this.env.OPENAI_API_KEY, extracted).catch((error) => {
          console.log(JSON.stringify({ model: "gpt-6-luna", ok: false, error: error instanceof Error ? error.message : "throw" }));
          return extracted;
        })
      : extracted;
    if (draft) {
      await this.attachSourceEmail(draft, email, subject, text, html);
      console.log(
        JSON.stringify({
          ...bookingParseLog("new", draft),
          sourceEmailChars: draft.sourceEmail.length,
          sourceEmailImageChars: draft.sourceEmailImage.length,
        }),
      );
    }
    if (!draft?.guestName || !draft.checkIn || !draft.checkOut) {
      await this.fanout(forwardMessage({ from: email.from, to: email.to, subject, text }));
      return;
    }
    const existing = await existingOpsBooking(this.env.OPS_OPEN_API_TOKEN || "", draft.pmsCode);
    if (existing) {
      await this.fanout(`Booking ${draft.pmsCode} đã có trên Ops: ${existing.code}`);
      return;
    }
    const open = this.openDraftByCode(draft.pmsCode);
    if (open) {
      console.log(JSON.stringify({ pmsCode: draft.pmsCode, status: open.status, resume: true }));
      await this.offerSuggestedBooking(open.draft);
      return;
    }
    draft.id = crypto.randomUUID().slice(0, 8);
    this.saveDraft("", "ask", draft);
    await this.offerSuggestedBooking(draft);
  }

  async handleWebsite(input: WebsiteBookingInput) {
    if (!this.env.TELEGRAM_BOT_TOKEN || !this.deskChatIds().length) throw new Error("Chưa có Telegram");
    const draft = websiteDraft(input);
    draft.id = crypto.randomUUID().slice(0, 8);
    this.saveDraft("", "ask", draft);
    await this.fanout(askText(draft), this.askButtons(draft.id), draft.id);
    return draft.id;
  }

  async handleTelegram(update: TelegramUpdate) {
    this.rememberUser(update);
    const callback = update.callback_query;
    const chatId = callback?.message?.chat?.id || update.message?.chat?.id;
    const text = update.message?.text || "";
    if (!chatId || !this.env.TELEGRAM_BOT_TOKEN) return;
    const target = String(chatId);
    const today = todayInVietnam();
    if (isStartCommand(text) || foldStart(text)) {
      await this.rememberChat(chatId);
      await this.notify(target, STARTED);
      await this.notify(target, "Chọn một câu hỏi:", deskMenu());
      await setDeskCommands(this.env.TELEGRAM_BOT_TOKEN).catch((error) => {
        console.log(`telegram commands: ${error instanceof Error ? error.message : "lỗi"}`);
      });
      return;
    }
    if (isStopCommand(text)) {
      await this.forgetChat(chatId);
      await this.notify(target, "Đã tắt thông báo email.");
      return;
    }
    const button = deskButtonIntent(callback?.data || "", today);
    if (button) {
      if (callback?.id) await answerCallback(this.env.TELEGRAM_BOT_TOKEN, callback.id);
      await this.answerDesk(target, button);
      return;
    }
    if (text) {
      const intent = parseDeskAsk(text, today);
      const bareRoom = /^\d{2,4}$/.test(text.trim());
      if (intent.kind !== "none" && !(bareRoom && this.openDraft(target))) {
        await this.answerDesk(target, intent);
        return;
      }
    }
    const data = callback?.data || "";
    if (data.startsWith("x:")) {
      if (callback?.id) await answerCallback(this.env.TELEGRAM_BOT_TOKEN, callback.id);
      if (this.deskChatIds().includes(target)) await this.cancelOps(target, data.slice(2));
      return;
    }
    if (data.startsWith("e:")) {
      if (callback?.id) await answerCallback(this.env.TELEGRAM_BOT_TOKEN, callback.id);
      if (this.deskChatIds().includes(target)) await this.amendOps(target, data.slice(2));
      return;
    }
    const action = data ? data.slice(0, 1) : replyAction(text);
    const draftId = data.includes(":") ? data.split(":")[1] : this.openDraft(target)?.id || "";
    const draft = draftId ? this.draftById(draftId) : this.openDraft(target);
    if (!draft || !action) {
      if (callback?.id) await answerCallback(this.env.TELEGRAM_BOT_TOKEN, callback.id);
      if (text && !callback && !draft && shouldOfferDeskHelp(text)) {
        if (!this.deskChatIds().includes(target)) {
          await this.notify(target, "Chỉ @xxxlevn và @monical48 xem được số liệu.");
          return;
        }
        const guessed: DeskIntent = text.trim().startsWith("/")
          ? { kind: "help" }
          : await classifyDeskAsk(text, this.env.OPENAI_API_KEY || "", today);
        await this.answerDesk(target, guessed.kind === "none" ? { kind: "help" } : guessed);
      }
      return;
    }
    if (!this.claimDraft(draft.id, target)) {
      if (callback?.id) await answerCallback(this.env.TELEGRAM_BOT_TOKEN, callback.id, "Tin này đã được người kia nhận.");
      return;
    }
    await this.dropOtherCopies(draft.id, target);
    if (callback?.id) await answerCallback(this.env.TELEGRAM_BOT_TOKEN, callback.id);
    if (action === "c" || action === "check") {
      if (action === "c") {
        draft.roomNumbers = [];
        draft.roomNumber = "";
      }
      await this.checkDraft(target, draft);
    } else if (action === "s" || action === "skip") await this.askRoom(target, draft);
    else if (action === "p") await this.useRoom(target, draft, data.split(":")[2] || "");
    else if (action === "room") await this.useRoom(target, draft, text.trim());
    else if (action === "y" || action === "create") await this.createDraft(target, draft);
    else if (action === "n" || action === "cancel") {
      this.setStatus(draft.id, "cancelled");
      await this.notify(target, `Đã huỷ draft ${draft.pmsCode || draft.guestName}.`);
    }
  }

  private async answerDesk(chatId: string, intent: DeskIntent) {
    if (!this.deskChatIds().includes(chatId)) {
      await this.notify(chatId, "Chỉ @xxxlevn và @monical48 xem được số liệu.");
      return;
    }
    if (intent.kind === "help" || intent.kind === "none") {
      await this.notify(chatId, deskHelp(), deskMenu());
      return;
    }
    const today = todayInVietnam();
    const loaded = await loadDesk(this.env.OPS_OPEN_API_TOKEN || "", deskQueryDate(intent, today), intent.kind === "find" ? intent.query : "");
    if (!loaded.ok) {
      await this.notify(chatId, loaded.error);
      return;
    }
    const buttons = intent.kind === "summary" ? deskMenu() : [];
    await this.notify(chatId, formatDesk(intent, loaded.brief).slice(0, 4000), buttons);
  }

  private askButtons(id: string) {
    return [
      [
        { text: "Check phòng trống", data: `c:${id}` },
        { text: "Không cần check", data: `s:${id}` },
      ],
      [{ text: "Huỷ", data: `n:${id}` }],
    ];
  }

  private rememberUser(update: TelegramUpdate) {
    const from = update.message?.from || update.callback_query?.from;
    const chatId = update.message?.chat?.id || update.callback_query?.message?.chat?.id;
    const username = normalizeTelegramUsername(from?.username);
    if (!username || !chatId) return;
    this.ensureChats();
    const id = String(chatId);
    this.sql`INSERT OR REPLACE INTO telegram_users (username, chat_id) VALUES (${username}, ${id})`;
  }

  private deskChatIds() {
    this.ensureChats();
    const known = this.sql<UserRow>`SELECT username, chat_id FROM telegram_users`.map((row) => ({
      username: row.username,
      chatId: row.chat_id,
    }));
    const fallbackId = this.env.TELEGRAM_CHAT_ID || this.chatIds()[0] || "";
    return deskChatIds(known, fallbackId ? [fallbackId] : []);
  }

  private async fanout(text: string, buttons: { text: string; data: string }[][] = [], draftId = "") {
    const owner = draftId ? this.draftOwner(draftId) : "";
    const chats = owner ? [owner] : this.deskChatIds();
    const sent = await Promise.all(
      chats.map(async (chatId) => {
        try {
          const messageId = await sendTelegram(this.env.TELEGRAM_BOT_TOKEN, chatId, text, buttons);
          return { chatId, messageId };
        } catch (error) {
          console.log(`telegram: ${error instanceof Error ? error.message : "gửi thất bại"}`);
          return { chatId, messageId: 0 };
        }
      }),
    );
    if (!draftId) return;
    for (const row of sent) {
      if (row.messageId) this.rememberCopy(draftId, row.chatId, row.messageId);
    }
  }

  private claimDraft(id: string, chatId: string) {
    this.ensureChats();
    const row = this.sql<{ chat_id: string }>`SELECT chat_id FROM booking_drafts WHERE id = ${id} LIMIT 1`[0];
    if (!row) return false;
    if (row.chat_id === chatId) return true;
    if (row.chat_id) return false;
    this.sql`UPDATE booking_drafts SET chat_id = ${chatId} WHERE id = ${id} AND chat_id = ''`;
    const next = this.sql<{ chat_id: string }>`SELECT chat_id FROM booking_drafts WHERE id = ${id} LIMIT 1`[0];
    return next?.chat_id === chatId;
  }

  private async dropOtherCopies(draftId: string, keepChatId: string) {
    const rows = this.sql<CopyRow>`SELECT chat_id, message_id FROM draft_messages WHERE draft_id = ${draftId} AND chat_id != ${keepChatId}`;
    await Promise.all(
      rows.map((row) =>
        deleteTelegram(this.env.TELEGRAM_BOT_TOKEN, row.chat_id, row.message_id).catch((error) => {
          console.log(`telegram: ${error instanceof Error ? error.message : "xoá thất bại"}`);
        }),
      ),
    );
    this.sql`DELETE FROM draft_messages WHERE draft_id = ${draftId} AND chat_id != ${keepChatId}`;
  }

  async rememberChat(chatId: number) {
    this.ensureChats();
    this.sql`INSERT OR REPLACE INTO telegram_chats (chat_id) VALUES (${String(chatId)})`;
  }

  async forgetChat(chatId: number) {
    this.ensureChats();
    this.sql`DELETE FROM telegram_chats WHERE chat_id = ${String(chatId)}`;
  }

  private async offerSuggestedBooking(draft: BookingDraft) {
    if (!draft.checkIn || !draft.checkOut) {
      await this.fanout(askText(draft), this.askButtons(draft.id), draft.id);
      return;
    }
    const catalog = await roomCatalog(this.env.OPS_OPEN_API_TOKEN || "", draft.checkIn, draft.checkOut);
    if (!catalog.ok) {
      await this.fanout(`${askText(draft)}\n${catalog.error}`, this.askButtons(draft.id), draft.id);
      return;
    }
    const suggestion = suggestRoomsForDraft(draft, catalog.types);
    console.log(JSON.stringify({ suggest: suggestion }));
    if (!suggestion.ok) {
      this.saveDraft("", suggestion.opsType ? "pick" : "ask", draft);
      if (suggestion.opsType) {
        draft.roomType = suggestion.opsType;
        draft.roomNumbers = [];
        draft.roomNumber = "";
        await this.fanout([askText(draft), suggestion.error].filter(Boolean).join("\n"), [], draft.id);
        await this.fanoutPickSameType(draft, catalog.types);
      } else {
        await this.fanout([askText(draft), suggestion.error].filter(Boolean).join("\n"), this.askButtons(draft.id), draft.id);
      }
      return;
    }
    draft.roomType = suggestion.opsType;
    draft.roomNumbers = suggestion.suggested;
    draft.roomNumber = suggestion.suggested[0] || "";
    draft.roomTypeByNumber = Object.fromEntries(suggestion.suggested.map((room) => [room, suggestion.opsType]));
    this.saveDraft("", "confirm", draft);
    await this.fanout(
      suggestText(draft, suggestion.opsType, suggestion.alternatives),
      [
        [
          { text: "Tạo trên Ops", data: `y:${draft.id}` },
          { text: "Đổi phòng cùng hạng", data: `c:${draft.id}` },
        ],
        [{ text: "Huỷ", data: `n:${draft.id}` }],
      ],
      draft.id,
    );
  }

  private async fanoutPickSameType(draft: BookingDraft, types: { type: string; code: string; rooms: string[] }[]) {
    const chats = this.deskChatIds();
    for (const chatId of chats) {
      await this.checkDraft(chatId, draft, types);
    }
  }

  private async checkDraft(chatId: string, draft: BookingDraft, presetTypes?: { type: string; code: string; rooms: string[] }[]) {
    if (!draft.checkIn || !draft.checkOut) {
      await this.notify(chatId, "Thiếu ngày nhận hoặc trả, chưa check được phòng.");
      return;
    }
    const catalog = presetTypes
      ? { ok: true as const, error: "", types: presetTypes }
      : await roomCatalog(this.env.OPS_OPEN_API_TOKEN || "", draft.checkIn, draft.checkOut);
    if (!catalog.ok) {
      await this.notify(chatId, catalog.error);
      return;
    }
    const selected = draftRoomNumbers(draft);
    const wantedType = draft.rooms[selected.length]?.roomType || draft.roomType;
    const matched = catalogTypeFor(wantedType, catalog.types);
    if (matched) draft.roomType = matched.type;
    const groups = matched
      ? [{ ...matched, rooms: sortRoomsLowToHigh(matched.rooms) }]
      : catalog.types.map((row) => ({ ...row, rooms: sortRoomsLowToHigh(row.rooms) }));
    const taken = new Set(selected);
    const picks = groups.flatMap((row) =>
      row.rooms
        .filter((room) => !taken.has(room))
        .map((room) => ({ room, type: row.type, label: matched ? room : `${row.type} ${room}` })),
    );
    draft.roomTypeByNumber = {
      ...(draft.roomTypeByNumber || {}),
      ...Object.fromEntries(picks.map((row) => [row.room, row.type])),
    };
    this.saveDraft(chatId, picks.length ? "pick" : "room", draft);
    const need = roomsNeeded(draft);
    const note = [
      matched ? `Hạng Ops: ${matched.type} · chọn tầng thấp → cao` : unmappedRoomTypeText(wantedType),
      need > 1 ? `Chọn phòng ${selected.length + 1}/${need}.` : "Chọn phòng khác trong cùng hạng.",
    ]
      .filter(Boolean)
      .join("\n");
    await this.notify(
      chatId,
      offerRoomsText(
        draft,
        groups.map((row) => ({ type: row.type, rooms: row.rooms.filter((room) => !taken.has(room)) })),
        note,
      ),
      this.roomButtons(draft.id, picks),
    );
  }

  private async askRoom(chatId: string, draft: BookingDraft) {
    this.saveDraft(chatId, "room", draft);
    const need = roomsNeeded(draft);
    const selected = draftRoomNumbers(draft).length;
    await this.notify(
      chatId,
      `${offerRoomsText(draft, [])}\nTrả lời số phòng${need > 1 ? ` (${selected + 1}/${need})` : ""} nếu muốn gắn vào draft.`,
    );
  }

  private async useRoom(chatId: string, draft: BookingDraft, roomNumber: string) {
    if (!roomNumber) return;
    const mapped = draft.roomTypeByNumber?.[roomNumber];
    if (mapped) draft.roomType = mapped;
    const rooms = draftRoomNumbers(draft);
    if (!rooms.includes(roomNumber)) rooms.push(roomNumber);
    draft.roomNumbers = rooms;
    draft.roomNumber = rooms[0] || roomNumber;
    const need = roomsNeeded(draft);
    if (rooms.length < need) {
      this.saveDraft(chatId, "pick", draft);
      await this.notify(chatId, pickedText(draft));
      await this.checkDraft(chatId, draft);
      return;
    }
    this.saveDraft(chatId, "confirm", draft);
    await this.notify(chatId, pickedText(draft), [
      [
        { text: "Tạo trên Ops", data: `y:${draft.id}` },
        { text: "Chọn phòng khác", data: `c:${draft.id}` },
      ],
      [{ text: "Huỷ", data: `n:${draft.id}` }],
    ]);
  }

  private async createDraft(chatId: string, draft: BookingDraft) {
    const rooms = draftRoomNumbers(draft);
    if (!rooms.length) {
      await this.notify(chatId, "Chưa có số phòng. Check phòng trống hoặc trả lời số phòng.");
      return;
    }
    if (rooms.length < roomsNeeded(draft)) {
      await this.notify(chatId, `Booking cần ${roomsNeeded(draft)} phòng, mới chọn ${rooms.length}. Tiếp tục chọn phòng.`);
      await this.checkDraft(chatId, draft);
      return;
    }
    const token = this.env.OPS_OPEN_API_TOKEN || "";
    if (!token) {
      await this.notify(chatId, "Chưa có token Open API của Ops, chưa tạo được booking.");
      return;
    }
    try {
      const existing = await existingOpsBooking(token, draft.pmsCode);
      if (existing) {
        this.setStatus(draft.id, "done");
        await this.notify(chatId, `Booking ${draft.pmsCode} đã có trên Ops: ${existing.code}`);
        return;
      }
      const created = await createOpsBooking(token, draft);
      this.setStatus(draft.id, "done");
      await this.notify(chatId, createdText(draft, created.id, created.pmsCode));
    } catch (error) {
      await this.notify(chatId, `Chưa tạo được booking: ${error instanceof Error ? error.message : "lỗi Ops"}`);
    }
  }

  private async amendOps(chatId: string, opsId: string) {
    const token = this.env.OPS_OPEN_API_TOKEN || "";
    if (!token) {
      await this.notify(chatId, "Chưa có token Open API của Ops, chưa sửa được booking.");
      return;
    }
    const saved = this.amendDraft(opsId);
    if (!saved) {
      await this.notify(chatId, "Không còn bản sửa booking này. Đợi email AMENDED mới.");
      return;
    }
    try {
      const updated = await amendOpsBooking(token, opsId, saved.draft, saved.opsType);
      await this.notify(chatId, `Đã sửa mã Ops ${updated.code} trên Ops.`);
    } catch (error) {
      await this.notify(chatId, `Chưa sửa được booking: ${error instanceof Error ? error.message : "lỗi Ops"}`);
    }
  }

  private async cancelOps(chatId: string, opsId: string) {
    const token = this.env.OPS_OPEN_API_TOKEN || "";
    if (!token) {
      await this.notify(chatId, "Chưa có token Open API của Ops, chưa huỷ được booking.");
      return;
    }
    try {
      const cancelled = await cancelOpsBooking(token, opsId, this.cancelEmail(opsId));
      await this.notify(chatId, `Đã huỷ mã Ops ${cancelled.code} trên Ops.`);
    } catch (error) {
      await this.notify(chatId, `Chưa huỷ được booking: ${error instanceof Error ? error.message : "lỗi Ops"}`);
    }
  }

  private roomButtons(id: string, picks: { room: string; label: string }[]) {
    const width = picks.some((row) => row.label.length > 6) ? 2 : 3;
    const rows: { text: string; data: string }[][] = [];
    for (let index = 0; index < picks.length; index += width) {
      rows.push(picks.slice(index, index + width).map((row) => ({ text: row.label, data: `p:${id}:${row.room}` })));
    }
    rows.push([{ text: "Huỷ", data: `n:${id}` }]);
    return rows;
  }

  private async notify(
    chatId: string,
    text: string,
    buttons: { text: string; data: string }[][] = [],
  ) {
    try {
      await sendTelegram(this.env.TELEGRAM_BOT_TOKEN, chatId, text, buttons);
    } catch (error) {
      const message = error instanceof Error ? error.message : "gửi thất bại";
      console.log(`telegram: ${message}`);
      if (!buttons.length) return;
      try {
        await sendTelegram(this.env.TELEGRAM_BOT_TOKEN, chatId, text);
      } catch (retryError) {
        console.log(`telegram: ${retryError instanceof Error ? retryError.message : "gửi thất bại"}`);
      }
    }
  }

  private ensureChats() {
    this.sql`CREATE TABLE IF NOT EXISTS telegram_chats (chat_id TEXT PRIMARY KEY)`;
    this.sql`CREATE TABLE IF NOT EXISTS telegram_users (username TEXT PRIMARY KEY, chat_id TEXT NOT NULL)`;
    this.sql`CREATE TABLE IF NOT EXISTS booking_drafts (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      status TEXT NOT NULL,
      payload TEXT NOT NULL
    )`;
    this.sql`CREATE TABLE IF NOT EXISTS draft_messages (
      draft_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      message_id INTEGER NOT NULL,
      PRIMARY KEY (draft_id, chat_id, message_id)
    )`;
    this.sql`CREATE TABLE IF NOT EXISTS cancel_emails (
      ops_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL
    )`;
    this.sql`CREATE TABLE IF NOT EXISTS amend_emails (
      ops_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL
    )`;
  }

  private async attachSourceEmail(
    draft: BookingDraft,
    email: AgentEmail,
    subject: string,
    text: string,
    html: string,
  ) {
    draft.sourceEmail = captureSourceEmail({ from: email.from, to: email.to, subject, text });
    draft.sourceEmailImage = html
      ? await screenshotEmailHtml(html, this.env as Env & { CF_ACCOUNT_ID?: string; CF_API_TOKEN?: string }).catch((error) => {
          console.log(JSON.stringify({ screenshot: false, error: error instanceof Error ? error.message : "throw" }));
          return "";
        })
      : "";
  }

  private saveCancelEmail(opsId: string, draft: BookingDraft) {
    this.ensureChats();
    this.sql`INSERT OR REPLACE INTO cancel_emails (ops_id, payload) VALUES (${opsId}, ${JSON.stringify({
      sourceEmail: draft.sourceEmail,
      sourceEmailImage: draft.sourceEmailImage,
    })})`;
  }

  private cancelEmail(opsId: string) {
    this.ensureChats();
    const row = this.sql<{ payload: string }>`SELECT payload FROM cancel_emails WHERE ops_id = ${opsId} LIMIT 1`[0];
    if (!row) return { sourceEmail: "", sourceEmailImage: "" };
    const parsed = JSON.parse(row.payload) as { sourceEmail?: string; sourceEmailImage?: string };
    return { sourceEmail: parsed.sourceEmail || "", sourceEmailImage: parsed.sourceEmailImage || "" };
  }

  private saveAmend(opsId: string, draft: BookingDraft, opsType: string) {
    this.ensureChats();
    this.sql`INSERT OR REPLACE INTO amend_emails (ops_id, payload) VALUES (${opsId}, ${JSON.stringify({ draft, opsType })})`;
  }

  private amendDraft(opsId: string) {
    this.ensureChats();
    const row = this.sql<{ payload: string }>`SELECT payload FROM amend_emails WHERE ops_id = ${opsId} LIMIT 1`[0];
    if (!row) return null;
    const parsed = JSON.parse(row.payload) as { draft?: BookingDraft; opsType?: string };
    return parsed.draft ? { draft: parsed.draft, opsType: parsed.opsType || "" } : null;
  }

  private chatIds() {
    this.ensureChats();
    return this.sql<ChatRow>`SELECT chat_id FROM telegram_chats`.map((row) => row.chat_id);
  }

  private saveDraft(chatId: string, status: string, draft: BookingDraft) {
    this.ensureChats();
    const payload = JSON.stringify(draft);
    const current = this.sql<{ chat_id: string }>`SELECT chat_id FROM booking_drafts WHERE id = ${draft.id} LIMIT 1`[0];
    const owner = current?.chat_id || chatId;
    this.sql`INSERT OR REPLACE INTO booking_drafts (id, chat_id, status, payload) VALUES (${draft.id}, ${owner}, ${status}, ${payload})`;
  }

  private draftOwner(id: string) {
    this.ensureChats();
    return this.sql<{ chat_id: string }>`SELECT chat_id FROM booking_drafts WHERE id = ${id} LIMIT 1`[0]?.chat_id || "";
  }

  private rememberCopy(draftId: string, chatId: string, messageId: number) {
    this.ensureChats();
    this.sql`INSERT OR REPLACE INTO draft_messages (draft_id, chat_id, message_id) VALUES (${draftId}, ${chatId}, ${messageId})`;
  }

  private setStatus(id: string, status: string) {
    this.ensureChats();
    this.sql`UPDATE booking_drafts SET status = ${status} WHERE id = ${id}`;
  }

  private openDraft(chatId: string) {
    this.ensureChats();
    const row = this.sql<DraftRow>`SELECT id, chat_id, status, payload FROM booking_drafts
      WHERE status IN ('ask', 'room', 'pick', 'confirm')
        AND (
          chat_id = ${chatId}
          OR (
            chat_id = ''
            AND id IN (SELECT draft_id FROM draft_messages WHERE chat_id = ${chatId})
          )
        )
      ORDER BY rowid DESC LIMIT 1`[0];
    return row ? this.parseDraft(row) : null;
  }

  private openDraftByCode(code: string) {
    if (!code) return null;
    this.ensureChats();
    const rows = this.sql<DraftRow>`SELECT id, chat_id, status, payload FROM booking_drafts WHERE status IN ('ask', 'room', 'pick', 'confirm')`;
    const row = rows.find((item) => {
      const draft = JSON.parse(item.payload) as BookingDraft;
      return draft.pmsCode === code;
    });
    return row ? { status: row.status, draft: this.parseDraft(row) } : null;
  }

  private draftById(id: string) {
    this.ensureChats();
    const row = this.sql<DraftRow>`SELECT id, chat_id, status, payload FROM booking_drafts WHERE id = ${id} LIMIT 1`[0];
    if (!row || row.status === "done" || row.status === "cancelled") return null;
    return this.parseDraft(row);
  }

  private parseDraft(row: DraftRow) {
    const draft = JSON.parse(row.payload) as BookingDraft;
    draft.id = row.id;
    return draft;
  }
}

function agentStub(env: Env) {
  return env.EmailAgent.get(env.EmailAgent.idFromName("agent"));
}

function websiteToken(env: Env) {
  return (env as Env & { WEBSITE_API_TOKEN?: string }).WEBSITE_API_TOKEN || "";
}

function websiteResponse(request: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...websiteCors(request) },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/web/bookings") {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: websiteCors(request) });
      if (request.method !== "POST") return websiteResponse(request, { ok: false, error: "Chỉ nhận POST" }, 405);
      if (!websiteAuthorized(request, websiteToken(env))) return websiteResponse(request, { ok: false, error: "Unauthorized" }, 401);
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return websiteResponse(request, { ok: false, error: "JSON không hợp lệ" }, 400);
      }
      try {
        const id = await agentStub(env).handleWebsite(parseWebsiteBooking(body));
        return websiteResponse(request, { ok: true, id }, 201);
      } catch (error) {
        return websiteResponse(request, { ok: false, error: error instanceof Error ? error.message : "Không nhận được đặt phòng" }, 400);
      }
    }
    if (url.pathname !== "/telegram") return new Response("ops-email-agent");
    const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
    if (!env.TELEGRAM_WEBHOOK_SECRET || !sameSecret(provided, env.TELEGRAM_WEBHOOK_SECRET)) {
      return new Response("Unauthorized", { status: 401 });
    }
    const update = (await request.json()) as TelegramUpdate;
    await agentStub(env).handleTelegram(update);
    return new Response("ok");
  },
  async email(message, env) {
    await routeAgentEmail(message, env, {
      resolver: createAddressBasedEmailResolver("EmailAgent"),
    });
  },
} satisfies ExportedHandler<Env>;
