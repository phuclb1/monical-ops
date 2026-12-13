import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const formSubmissions = sqliteTable("form_submissions", {
  id: text("id").primaryKey(),
  formCode: text("form_code").notNull(),
  shiftId: text("shift_id"),
  roomId: text("room_id"),
  stayId: text("stay_id"),
  date: text("date").notNull(),
  payload: text("payload").notNull(),
  signature: text("signature"),
  submittedBy: text("submitted_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at"),
});

export const incidents = sqliteTable("incidents", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  location: text("location"),
  roomId: text("room_id"),
  description: text("description").notNull(),
  severity: text("severity").notNull(),
  status: text("status").notNull(),
  photo: text("photo"),
  reportedBy: text("reported_by").notNull(),
  approvedBy: text("approved_by"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const breakfasts = sqliteTable("breakfasts", {
  id: text("id").primaryKey(),
  date: text("date").notNull().unique(),
  adults: integer("adults").notNull().default(0),
  children: integer("children").notNull().default(0),
  vegetarian: integer("vegetarian").notNull().default(0),
  allergy: integer("allergy").notNull().default(0),
  early: integer("early").notNull().default(0),
  takeaway: integer("takeaway").notNull().default(0),
  notes: text("notes"),
  sentBy: text("sent_by"),
  confirmedBy: text("confirmed_by"),
  confirmedAt: text("confirmed_at"),
  actualAdults: integer("actual_adults"),
  actualChildren: integer("actual_children"),
  updatedAt: text("updated_at").notNull(),
});

export const notifications = sqliteTable("notifications", {
  id: text("id").primaryKey(),
  userId: text("user_id"),
  role: text("role"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  link: text("link"),
  read: integer("read", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
});

export const auditLogs = sqliteTable("audit_logs", {
  id: text("id").primaryKey(),
  entity: text("entity").notNull(),
  entityId: text("entity_id").notNull(),
  action: text("action").notNull(),
  actorId: text("actor_id").notNull(),
  beforeJson: text("before_json"),
  afterJson: text("after_json"),
  createdAt: text("created_at").notNull(),
});

export const controlIssueStates = sqliteTable("control_issue_states", {
  fingerprint: text("fingerprint").primaryKey(),
  kind: text("kind").notNull(),
  bookingId: text("booking_id").notNull(),
  firstSeenAt: text("first_seen_at").notNull(),
  lastSeenAt: text("last_seen_at").notNull(),
  resolvedAt: text("resolved_at"),
  resolvedBy: text("resolved_by"),
  resolveNote: text("resolve_note"),
});

export const zaloOutbox = sqliteTable("zalo_outbox", {
  id: text("id").primaryKey(),
  actorId: text("actor_id").notNull(),
  groupId: text("group_id").notNull(),
  body: text("body").notNull(),
  image: text("image"),
  status: text("status").notNull(),
  attempts: integer("attempts").notNull().default(0),
  error: text("error"),
  claimId: text("claim_id"),
  claimedAt: text("claimed_at"),
  sentAt: text("sent_at"),
  createdAt: text("created_at").notNull(),
});

export const zaloAgentJobs = sqliteTable("zalo_agent_jobs", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  actorId: text("actor_id").notNull(),
  payload: text("payload").notNull().default("{}"),
  status: text("status").notNull(),
  events: text("events").notNull().default("[]"),
  result: text("result"),
  attempts: integer("attempts").notNull().default(0),
  error: text("error"),
  claimId: text("claim_id"),
  claimedAt: text("claimed_at"),
  finishedAt: text("finished_at"),
  createdAt: text("created_at").notNull(),
});

export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
  updatedBy: text("updated_by"),
});

export const loginEvents = sqliteTable("login_events", {
  id: text("id").primaryKey(),
  userId: text("user_id"),
  username: text("username").notNull(),
  result: text("result").notNull(),
  ip: text("ip"),
  userAgent: text("user_agent"),
  browser: text("browser"),
  createdAt: text("created_at").notNull(),
});

export const expenses = sqliteTable("expenses", {
  id: text("id").primaryKey(),
  spentOn: text("spent_on").notNull(),
  category: text("category").notNull(),
  amount: integer("amount").notNull(),
  hasInvoice: integer("has_invoice", { mode: "boolean" }).notNull().default(false),
  fundedBy: text("funded_by").notNull(),
  spentBy: text("spent_by").notNull().default(""),
  note: text("note"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const sepayTransactions = sqliteTable("sepay_transactions", {
  id: text("id").primaryKey(),
  gateway: text("gateway").notNull(),
  accountNumber: text("account_number").notNull(),
  subAccount: text("sub_account").notNull().default(""),
  code: text("code").notNull().default(""),
  content: text("content").notNull(),
  description: text("description").notNull().default(""),
  transferType: text("transfer_type").notNull(),
  transferAmount: integer("transfer_amount").notNull(),
  accumulated: integer("accumulated").notNull().default(0),
  referenceCode: text("reference_code").notNull().default(""),
  transactionDate: text("transaction_date").notNull(),
  notified: integer("notified", { mode: "boolean" }).notNull().default(false),
  receivedAt: text("received_at").notNull(),
});

export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  userAgent: text("user_agent"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});
