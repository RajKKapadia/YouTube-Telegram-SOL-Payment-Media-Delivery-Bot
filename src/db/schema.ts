import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  username: text("username"),
  displayName: text("display_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const products = pgTable(
  "products",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    mediaType: text("media_type").notNull(),
    priceLamports: bigint("price_lamports", { mode: "bigint" }).notNull(),
    whatYouGet: text("what_you_get").notNull(),
    telegramFileId: text("telegram_file_id").notNull(),
    active: boolean("active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    activeIdx: index("products_active_idx").on(table.active),
    mediaTypeIdx: index("products_media_type_idx").on(table.mediaType),
  }),
);

export const orders = pgTable(
  "orders",
  {
    id: text("id").primaryKey(),
    telegramUserId: text("telegram_user_id")
      .notNull()
      .references(() => users.id),
    username: text("username"),
    productId: text("product_id")
      .notNull()
      .references(() => products.id),
    expectedAmountLamports: bigint("expected_amount_lamports", { mode: "bigint" }).notNull(),
    receivedAmountLamports: bigint("received_amount_lamports", { mode: "bigint" }).notNull(),
    recipientWallet: text("recipient_wallet").notNull(),
    paymentReference: text("payment_reference").notNull(),
    memo: text("memo").notNull(),
    status: text("status").default("pending_payment").notNull(),
    txSignature: text("tx_signature"),
    adminNote: text("admin_note"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    userIdx: index("orders_user_idx").on(table.telegramUserId),
    statusIdx: index("orders_status_idx").on(table.status),
    referenceUnique: uniqueIndex("orders_payment_reference_unique").on(table.paymentReference),
    txSignatureIdx: index("orders_tx_signature_idx").on(table.txSignature),
  }),
);

export const payments = pgTable(
  "payments",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    txSignature: text("tx_signature").notNull(),
    amountLamports: bigint("amount_lamports", { mode: "bigint" }).notNull(),
    confirmationStatus: text("confirmation_status").notNull(),
    validationStatus: text("validation_status").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    orderIdx: index("payments_order_idx").on(table.orderId),
    txUnique: uniqueIndex("payments_tx_signature_unique").on(table.txSignature),
  }),
);

export const mockPayments = pgTable(
  "mock_payments",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    txSignature: text("tx_signature").notNull(),
    amountLamports: bigint("amount_lamports", { mode: "bigint" }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    orderIdx: index("mock_payments_order_idx").on(table.orderId),
    txUnique: uniqueIndex("mock_payments_tx_signature_unique").on(table.txSignature),
  }),
);

export const deliveries = pgTable(
  "deliveries",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    mediaFileId: text("media_file_id").notNull(),
    deliveryStatus: text("delivery_status").notNull(),
    telegramMessageId: integer("telegram_message_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    orderIdx: index("deliveries_order_idx").on(table.orderId),
  }),
);

export const supportTickets = pgTable(
  "support_tickets",
  {
    id: text("id").primaryKey(),
    telegramUserId: text("telegram_user_id")
      .notNull()
      .references(() => users.id),
    username: text("username"),
    orderId: text("order_id"),
    productHint: text("product_hint"),
    txSignature: text("tx_signature"),
    screenshotFileId: text("screenshot_file_id"),
    reason: text("reason").notNull(),
    status: text("status").default("open").notNull(),
    adminNote: text("admin_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    userIdx: index("support_tickets_user_idx").on(table.telegramUserId),
    statusIdx: index("support_tickets_status_idx").on(table.status),
  }),
);

export const adminAuditLogs = pgTable("admin_audit_logs", {
  id: text("id").primaryKey(),
  adminTelegramId: text("admin_telegram_id").notNull(),
  action: text("action").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type MockPayment = typeof mockPayments.$inferSelect;
export type Delivery = typeof deliveries.$inferSelect;
export type SupportTicket = typeof supportTickets.$inferSelect;
