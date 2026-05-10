import type { Bot } from "grammy";
import type { AppConfig } from "../config.js";

export async function notifyAdmins(bot: Bot, config: AppConfig, message: string): Promise<void> {
  await Promise.allSettled(
    config.adminTelegramIds.map((adminId) =>
      bot.api.sendMessage(adminId, message, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      }),
    ),
  );
}
