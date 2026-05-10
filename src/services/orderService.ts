import type { AppConfig } from "../config.js";
import type { Repositories } from "../db/repositories.js";
import type { Order, Product } from "../db/schema.js";
import { createPaymentReference } from "../payments/solanaPay.js";
import { createOrderId } from "../utils/ids.js";

export class OrderService {
  constructor(
    private readonly config: AppConfig,
    private readonly repositories: Repositories,
  ) {}

  async createOrder(input: {
    telegramUserId: string;
    username: string | null;
    product: Product;
  }): Promise<Order> {
    const orderId = createOrderId();
    const expiresAt = new Date(Date.now() + this.config.orderExpiryMinutes * 60_000);

    return this.repositories.createOrder({
      id: orderId,
      telegramUserId: input.telegramUserId,
      username: input.username,
      productId: input.product.id,
      expectedAmountLamports: input.product.priceLamports,
      recipientWallet: this.config.solanaRecipientWallet,
      paymentReference: createPaymentReference(),
      memo: orderId,
      expiresAt,
    });
  }
}
