import { and, desc, eq, gt, inArray, isNull, lt } from "drizzle-orm";
import type { Database } from "./client.js";
import {
  adminAuditLogs,
  deliveries,
  mockPayments,
  orders,
  payments,
  products,
  supportTickets,
  users,
  type Order,
  type Product,
  type SupportTicket,
} from "./schema.js";
import { createId } from "../utils/ids.js";

export interface OrderWithProduct {
  order: Order;
  product: Product;
}

export function createRepositories(db: Database) {
  return {
    async upsertUser(input: {
      id: string;
      username: string | null;
      displayName: string | null;
    }) {
      await db
        .insert(users)
        .values({
          id: input.id,
          username: input.username,
          displayName: input.displayName,
        })
        .onConflictDoUpdate({
          target: users.id,
          set: {
            username: input.username,
            displayName: input.displayName,
            updatedAt: new Date(),
          },
        });
    },

    async createProduct(input: {
      title: string;
      description: string;
      mediaType: string;
      priceLamports: bigint;
      whatYouGet: string;
      telegramFileId: string;
    }): Promise<Product> {
      const [product] = await db
        .insert(products)
        .values({
          id: createId("prod"),
          ...input,
        })
        .returning();
      if (!product) throw new Error("Failed to create product");
      return product;
    },

    async listActiveProducts(): Promise<Product[]> {
      return db.select().from(products).where(eq(products.active, true)).orderBy(desc(products.createdAt));
    },

    async listProducts(): Promise<Product[]> {
      return db.select().from(products).orderBy(desc(products.createdAt));
    },

    async getProduct(productId: string): Promise<Product | null> {
      const [product] = await db.select().from(products).where(eq(products.id, productId)).limit(1);
      return product ?? null;
    },

    async updateProduct(
      productId: string,
      patch: Partial<Pick<Product, "title" | "description" | "mediaType" | "priceLamports" | "whatYouGet" | "active">>,
    ): Promise<Product | null> {
      const [product] = await db
        .update(products)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(products.id, productId))
        .returning();
      return product ?? null;
    },

    async createOrder(input: {
      id: string;
      telegramUserId: string;
      username: string | null;
      productId: string;
      expectedAmountLamports: bigint;
      recipientWallet: string;
      paymentReference: string;
      memo: string;
      expiresAt: Date;
    }): Promise<Order> {
      const [order] = await db
        .insert(orders)
        .values({
          ...input,
          receivedAmountLamports: 0n,
        })
        .returning();
      if (!order) throw new Error("Failed to create order");
      return order;
    },

    async getOrder(orderId: string): Promise<Order | null> {
      const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
      return order ?? null;
    },

    async getOrderWithProduct(orderId: string): Promise<OrderWithProduct | null> {
      const [row] = await db
        .select({ order: orders, product: products })
        .from(orders)
        .innerJoin(products, eq(orders.productId, products.id))
        .where(eq(orders.id, orderId))
        .limit(1);
      return row ?? null;
    },

    async listPayableOrders(now = new Date(), limit = 25): Promise<Order[]> {
      return db
        .select()
        .from(orders)
        .where(
          and(
            inArray(orders.status, ["pending_payment", "partial_payment"]),
            gt(orders.expiresAt, now),
          ),
        )
        .orderBy(orders.createdAt)
        .limit(limit);
    },

    async expireStaleOrders(now = new Date()): Promise<Order[]> {
      return db
        .update(orders)
        .set({ status: "expired", updatedAt: now })
        .where(and(inArray(orders.status, ["pending_payment", "partial_payment"]), lt(orders.expiresAt, now)))
        .returning();
    },

    async markOrderPaid(orderId: string, receivedAmountLamports: bigint, txSignature: string): Promise<Order | null> {
      const now = new Date();
      const [order] = await db
        .update(orders)
        .set({
          status: "paid",
          receivedAmountLamports,
          txSignature,
          paidAt: now,
          updatedAt: now,
        })
        .where(eq(orders.id, orderId))
        .returning();
      return order ?? null;
    },

    async markOrderPartial(orderId: string, receivedAmountLamports: bigint, newPaymentReference: string): Promise<Order | null> {
      const [order] = await db
        .update(orders)
        .set({
          status: "partial_payment",
          receivedAmountLamports,
          paymentReference: newPaymentReference,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderId))
        .returning();
      return order ?? null;
    },

    async setOrderStatus(orderId: string, status: string): Promise<Order | null> {
      const [order] = await db
        .update(orders)
        .set({ status, updatedAt: new Date() })
        .where(eq(orders.id, orderId))
        .returning();
      return order ?? null;
    },

    async setOrderNote(orderId: string, adminNote: string): Promise<Order | null> {
      const [order] = await db
        .update(orders)
        .set({ adminNote, updatedAt: new Date() })
        .where(eq(orders.id, orderId))
        .returning();
      return order ?? null;
    },

    async markOrderDelivered(orderId: string): Promise<Order | null> {
      const now = new Date();
      const [order] = await db
        .update(orders)
        .set({ status: "delivered", deliveredAt: now, updatedAt: now })
        .where(eq(orders.id, orderId))
        .returning();
      return order ?? null;
    },

    async getPaymentBySignature(txSignature: string) {
      const [payment] = await db.select().from(payments).where(eq(payments.txSignature, txSignature)).limit(1);
      return payment ?? null;
    },

    async recordPayment(input: {
      orderId: string;
      txSignature: string;
      amountLamports: bigint;
      confirmationStatus: string;
      validationStatus: string;
      metadata: Record<string, unknown>;
    }) {
      const [payment] = await db
        .insert(payments)
        .values({
          id: createId("pay"),
          ...input,
        })
        .returning();
      if (!payment) throw new Error("Failed to record payment");
      return payment;
    },

    async createMockPayment(input: {
      orderId: string;
      txSignature: string;
      amountLamports: bigint;
    }) {
      const [payment] = await db
        .insert(mockPayments)
        .values({
          id: createId("mockpay"),
          ...input,
        })
        .returning();
      if (!payment) throw new Error("Failed to create mock payment");
      return payment;
    },

    async consumeMockPayment(orderId: string) {
      const [payment] = await db
        .select()
        .from(mockPayments)
        .where(and(eq(mockPayments.orderId, orderId), isNull(mockPayments.consumedAt)))
        .orderBy(mockPayments.createdAt)
        .limit(1);

      if (!payment) return null;

      const [consumed] = await db
        .update(mockPayments)
        .set({ consumedAt: new Date() })
        .where(eq(mockPayments.id, payment.id))
        .returning();

      return consumed ?? null;
    },

    async createDelivery(input: {
      orderId: string;
      mediaFileId: string;
      deliveryStatus: string;
      telegramMessageId: number | null;
    }) {
      await db.insert(deliveries).values({
        id: createId("del"),
        ...input,
      });
    },

    async createSupportTicket(input: {
      telegramUserId: string;
      username: string | null;
      orderId: string | null;
      productHint: string | null;
      txSignature: string | null;
      screenshotFileId: string | null;
      reason: string;
    }): Promise<SupportTicket> {
      const [ticket] = await db
        .insert(supportTickets)
        .values({
          id: createId("ticket"),
          ...input,
        })
        .returning();
      if (!ticket) throw new Error("Failed to create support ticket");
      return ticket;
    },

    async listSupportTickets(status?: string): Promise<SupportTicket[]> {
      const query = db.select().from(supportTickets).orderBy(desc(supportTickets.createdAt));
      if (!status) return query.limit(20);
      return db
        .select()
        .from(supportTickets)
        .where(eq(supportTickets.status, status))
        .orderBy(desc(supportTickets.createdAt))
        .limit(20);
    },

    async getSupportTicket(ticketId: string): Promise<SupportTicket | null> {
      const [ticket] = await db.select().from(supportTickets).where(eq(supportTickets.id, ticketId)).limit(1);
      return ticket ?? null;
    },

    async updateSupportTicket(ticketId: string, patch: Partial<Pick<SupportTicket, "status" | "adminNote">>) {
      const [ticket] = await db
        .update(supportTickets)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(supportTickets.id, ticketId))
        .returning();
      return ticket ?? null;
    },

    async recordAdminAction(input: {
      adminTelegramId: string;
      action: string;
      targetType: string;
      targetId: string;
      metadata?: Record<string, unknown>;
    }) {
      await db.insert(adminAuditLogs).values({
        id: createId("audit"),
        metadata: {},
        ...input,
      });
    },
  };
}

export type Repositories = ReturnType<typeof createRepositories>;
