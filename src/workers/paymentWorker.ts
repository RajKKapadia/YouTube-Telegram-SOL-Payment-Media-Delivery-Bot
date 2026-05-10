import type { Bot } from "grammy";
import type { AppServices } from "../services/appServices.js";
import { lamportsToSolString } from "../utils/amounts.js";
import { notifyAdmins } from "../services/notifications.js";

export function startPaymentWorker(bot: Bot, services: AppServices): () => void {
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;

    try {
      const expired = await services.repositories.expireStaleOrders();
      for (const order of expired) {
        await bot.api.sendMessage(order.telegramUserId, `Order ${order.id} expired. Create a new order if you still want to buy this product.`);
      }

      const orders = await services.repositories.listPayableOrders();
      for (const order of orders) {
        const outcome = await services.paymentService.checkOrder(order);

        if (outcome.kind === "paid") {
          await bot.api.sendMessage(order.telegramUserId, `Payment confirmed for ${order.id}. Delivering your media now.`);
          await services.deliveryService.deliverOrder(bot, order.id);
        }

        if (outcome.kind === "partial") {
          await bot.api.sendMessage(
            order.telegramUserId,
            [
              `Partial payment received for ${order.id}.`,
              `Received: ${lamportsToSolString(outcome.receivedLamports)} SOL`,
              `Remaining: ${lamportsToSolString(outcome.remainingLamports)} SOL`,
              "",
              outcome.paymentUrl,
            ].join("\n"),
            { link_preview_options: { is_disabled: true } },
          );
        }

        if (outcome.kind === "manual_review" || outcome.kind === "already_processed") {
          await notifyAdmins(
            bot,
            services.config,
            `Order <code>${order.id}</code> needs manual review. Result: <code>${outcome.kind}</code>`,
          );
        }
      }
    } catch (error) {
      console.error("Payment worker tick failed", error);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void tick(), services.config.paymentPollIntervalMs);
  void tick();
  return () => clearInterval(timer);
}
