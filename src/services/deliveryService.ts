import type { Bot } from "grammy";
import type { Repositories } from "../db/repositories.js";
import { escapeHtml } from "../utils/telegram.js";

export class DeliveryService {
  constructor(private readonly repositories: Repositories) {}

  async deliverOrder(bot: Bot, orderId: string): Promise<"delivered" | "not_found" | "already_delivered" | "failed"> {
    const row = await this.repositories.getOrderWithProduct(orderId);
    if (!row) return "not_found";
    if (row.order.status === "delivered" && row.order.deliveredAt) return "already_delivered";

    const caption = [
      `<b>${escapeHtml(row.product.title)}</b>`,
      "",
      escapeHtml(row.product.whatYouGet),
      "",
      `Order: <code>${escapeHtml(row.order.id)}</code>`,
    ].join("\n");

    try {
      const chatId = row.order.telegramUserId;
      const sent = await sendMedia(bot, chatId, row.product.mediaType, row.product.telegramFileId, caption);
      await this.repositories.createDelivery({
        orderId,
        mediaFileId: row.product.telegramFileId,
        deliveryStatus: "delivered",
        telegramMessageId: sent.message_id,
      });
      await this.repositories.markOrderDelivered(orderId);
      return "delivered";
    } catch (error) {
      await this.repositories.createDelivery({
        orderId,
        mediaFileId: row.product.telegramFileId,
        deliveryStatus: "failed",
        telegramMessageId: null,
      });
      console.error(`Failed to deliver order ${orderId}`, error);
      return "failed";
    }
  }
}

async function sendMedia(bot: Bot, chatId: string, mediaType: string, fileId: string, caption: string) {
  if (mediaType === "photo") {
    return bot.api.sendPhoto(chatId, fileId, { caption, parse_mode: "HTML" });
  }
  if (mediaType === "video") {
    return bot.api.sendVideo(chatId, fileId, { caption, parse_mode: "HTML" });
  }
  return bot.api.sendDocument(chatId, fileId, { caption, parse_mode: "HTML" });
}
