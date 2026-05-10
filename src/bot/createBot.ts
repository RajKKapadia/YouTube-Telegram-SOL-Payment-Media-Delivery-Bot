import QRCode from "qrcode";
import { Bot, InlineKeyboard, InputFile, type Context } from "grammy";
import type { AppServices } from "../services/appServices.js";
import type { Order, Product, SupportTicket } from "../db/schema.js";
import { getRemainingLamports, lamportsToSolString, parseSolToLamports } from "../utils/amounts.js";
import { escapeHtml, extractSolanaSignature, getDisplayName, getTelegramUserId, getUsername } from "../utils/telegram.js";
import { notifyAdmins } from "../services/notifications.js";

type ProductDraftStep = "media" | "title" | "description" | "price" | "what_you_get";
type SupportDraftStep = "order" | "tx" | "screenshot" | "reason";

interface ProductDraft {
  step: ProductDraftStep;
  mediaType?: "photo" | "video" | "document";
  telegramFileId?: string;
  title?: string;
  description?: string;
  priceLamports?: bigint;
}

interface SupportDraft {
  step: SupportDraftStep;
  orderId?: string | null;
  productHint?: string | null;
  txSignature?: string | null;
  screenshotFileId?: string | null;
}

interface UploadedMedia {
  mediaType: "photo" | "video" | "document";
  fileId: string;
}

export function createBot(services: AppServices): Bot {
  const bot = new Bot(services.config.botToken);
  const productDrafts = new Map<string, ProductDraft>();
  const supportDrafts = new Map<string, SupportDraft>();
  const noteDrafts = new Map<string, string>();

  bot.catch((error) => {
    console.error("Bot handler failed", error.error);
  });

  bot.command("start", async (ctx) => {
    await upsertTelegramUser(ctx, services);
    await ctx.reply(startMessage(services), {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("Browse Media", "menu").row().text("Refund / Support", "support"),
    });
  });

  bot.command("menu", async (ctx) => {
    await upsertTelegramUser(ctx, services);
    await showMenu(ctx, services);
  });

  bot.command("support", async (ctx) => {
    await upsertTelegramUser(ctx, services);
    const userId = getTelegramUserId(ctx);
    if (!userId) return;
    supportDrafts.set(userId, { step: "order" });
    await ctx.reply("Send your order ID if you have one. If not, send the product name.");
  });

  bot.command("admin", async (ctx) => {
    if (!(await requireAdmin(ctx, services))) return;
    await ctx.reply(adminHelp(), { parse_mode: "HTML" });
  });

  bot.command("addproduct", async (ctx) => {
    if (!(await requireAdmin(ctx, services))) return;
    const adminId = getTelegramUserId(ctx);
    if (!adminId) return;
    productDrafts.set(adminId, { step: "media" });
    await ctx.reply("Upload the product media now. Supported types: photo, video, document.");
  });

  bot.command("products", async (ctx) => {
    if (!(await requireAdmin(ctx, services))) return;
    const products = await services.repositories.listProducts();
    if (products.length === 0) {
      await ctx.reply("No products yet. Use /addproduct.");
      return;
    }
    for (const product of products) {
      await ctx.reply(formatProductAdmin(product), {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text(product.active ? "Deactivate" : "Activate", `admin:toggle_product:${product.id}`),
      });
    }
  });

  bot.command("editproduct", async (ctx) => {
    if (!(await requireAdmin(ctx, services))) return;
    const text = ctx.message?.text ?? "";
    const [, productId, field, ...valueParts] = text.split(" ");
    const value = valueParts.join(" ").trim();
    if (!productId || !field || !value) {
      await ctx.reply("Usage: /editproduct <product_id> <title|description|price|what|active> <value>");
      return;
    }

    const patch = buildProductPatch(field, value);
    if (!patch) {
      await ctx.reply("Unknown field. Use title, description, price, what, or active.");
      return;
    }

    const product = await services.repositories.updateProduct(productId, patch);
    if (!product) {
      await ctx.reply("Product not found.");
      return;
    }

    await recordAdmin(ctx, services, "edit_product", "product", product.id, { field });
    await ctx.reply(`Updated product ${product.id}.`);
  });

  bot.command("order", async (ctx) => {
    if (!(await requireAdmin(ctx, services))) return;
    const orderId = (ctx.message?.text ?? "").split(/\s+/)[1];
    if (!orderId) {
      await ctx.reply("Usage: /order <order_id>");
      return;
    }
    await sendOrderAdminView(ctx, services, orderId);
  });

  bot.command("note", async (ctx) => {
    if (!(await requireAdmin(ctx, services))) return;
    const [, orderId, ...noteParts] = (ctx.message?.text ?? "").split(" ");
    const note = noteParts.join(" ").trim();
    if (!orderId || !note) {
      await ctx.reply("Usage: /note <order_id> <admin note>");
      return;
    }
    const order = await services.repositories.setOrderNote(orderId, note);
    if (!order) {
      await ctx.reply("Order not found.");
      return;
    }
    await recordAdmin(ctx, services, "add_order_note", "order", orderId);
    await ctx.reply(`Saved note for ${orderId}.`);
  });

  bot.command("tickets", async (ctx) => {
    if (!(await requireAdmin(ctx, services))) return;
    const tickets = await services.repositories.listSupportTickets("open");
    if (tickets.length === 0) {
      await ctx.reply("No open support tickets.");
      return;
    }
    for (const ticket of tickets) {
      await sendTicketAdminView(ctx, ticket);
    }
  });

  bot.command("ticket", async (ctx) => {
    if (!(await requireAdmin(ctx, services))) return;
    const ticketId = (ctx.message?.text ?? "").split(/\s+/)[1];
    if (!ticketId) {
      await ctx.reply("Usage: /ticket <ticket_id>");
      return;
    }
    const ticket = await services.repositories.getSupportTicket(ticketId);
    if (!ticket) {
      await ctx.reply("Ticket not found.");
      return;
    }
    await sendTicketAdminView(ctx, ticket);
  });

  bot.on("callback_query:data", async (ctx) => {
    const data = ctx.callbackQuery.data;
    await ctx.answerCallbackQuery().catch(() => undefined);

    if (data.startsWith("type:")) {
      await showProductsByType(ctx, services, data.slice("type:".length));
      return;
    }

    if (data.startsWith("product:")) {
      await showProductDetail(ctx, services, data.slice("product:".length));
      return;
    }

    if (data === "menu") {
      await showMenu(ctx, services);
      return;
    }

    if (data.startsWith("buy:")) {
      await createOrderAndSendPayment(ctx, services, data.slice("buy:".length));
      return;
    }

    if (data.startsWith("paid:")) {
      await handlePaidButton(ctx, services, data.slice("paid:".length));
      return;
    }

    if (data.startsWith("support")) {
      const userId = getTelegramUserId(ctx);
      if (!userId) return;
      supportDrafts.set(userId, { step: "order" });
      await ctx.reply("Send your order ID if you have one. If not, send the product name.");
      return;
    }

    if (data.startsWith("admin:") && !(await requireAdmin(ctx, services))) return;

    if (data.startsWith("admin:toggle_product:")) {
      const productId = data.slice("admin:toggle_product:".length);
      const product = await services.repositories.getProduct(productId);
      if (!product) {
        await ctx.reply("Product not found.");
        return;
      }
      await services.repositories.updateProduct(product.id, { active: !product.active });
      await recordAdmin(ctx, services, "toggle_product", "product", product.id);
      await ctx.reply(`${product.title} is now ${product.active ? "inactive" : "active"}.`);
      return;
    }

    if (data.startsWith("admin:recheck:")) {
      await recheckOrderFromAdmin(ctx, services, data.slice("admin:recheck:".length));
      return;
    }

    if (data.startsWith("admin:resend:")) {
      const orderId = data.slice("admin:resend:".length);
      const result = await services.deliveryService.deliverOrder(bot, orderId);
      await recordAdmin(ctx, services, "resend_media", "order", orderId, { result });
      await ctx.reply(`Resend result: ${result}`);
      return;
    }

    if (data.startsWith("admin:status:")) {
      const [, , orderId, status] = data.split(":");
      if (!orderId || !status) return;
      await services.repositories.setOrderStatus(orderId, status);
      await recordAdmin(ctx, services, "set_order_status", "order", orderId, { status });
      await ctx.reply(`Order ${orderId} marked ${status}.`);
      return;
    }

    if (data.startsWith("admin:add_note:")) {
      const adminId = getTelegramUserId(ctx);
      const orderId = data.slice("admin:add_note:".length);
      if (!adminId) return;
      noteDrafts.set(adminId, orderId);
      await ctx.reply(`Send the note for ${orderId}.`);
      return;
    }

    if (data.startsWith("ticket:status:")) {
      const [, , ticketId, ...statusParts] = data.split(":");
      const status = statusParts.join(":");
      if (!ticketId || !status) return;
      await services.repositories.updateSupportTicket(ticketId, { status });
      await recordAdmin(ctx, services, "set_ticket_status", "support_ticket", ticketId, { status });
      await ctx.reply(`Ticket ${ticketId} marked ${status}.`);
    }
  });

  bot.on("message", async (ctx) => {
    const userId = getTelegramUserId(ctx);
    if (!userId) return;
    const text = ctx.message?.text;
    if (text?.startsWith("/")) return;

    if (noteDrafts.has(userId) && isAdminId(userId, services)) {
      const orderId = noteDrafts.get(userId);
      if (!orderId || !text) return;
      noteDrafts.delete(userId);
      await services.repositories.setOrderNote(orderId, text);
      await recordAdmin(ctx, services, "add_order_note", "order", orderId);
      await ctx.reply(`Saved note for ${orderId}.`);
      return;
    }

    const productDraft = productDrafts.get(userId);
    if (productDraft && isAdminId(userId, services)) {
      await continueProductDraft(ctx, services, productDrafts, productDraft);
      return;
    }

    const supportDraft = supportDrafts.get(userId);
    if (supportDraft) {
      await continueSupportDraft(ctx, services, supportDrafts, supportDraft);
    }
  });

  return bot;
}

async function showMenu(ctx: Context, services: AppServices) {
  const products = await services.repositories.listActiveProducts();
  if (products.length === 0) {
    await ctx.reply("No media products are available right now.");
    return;
  }

  const types = [...new Set(products.map((product) => product.mediaType))];
  const keyboard = new InlineKeyboard();
  for (const type of types) {
    keyboard.text(labelForMediaType(type), `type:${type}`).row();
  }
  keyboard.text("Refund / Support", "support");

  await ctx.reply("Choose a media type:", { reply_markup: keyboard });
}

async function showProductsByType(ctx: Context, services: AppServices, mediaType: string) {
  const products = (await services.repositories.listActiveProducts()).filter((product) => product.mediaType === mediaType);
  if (products.length === 0) {
    await ctx.reply("No products are available in this category right now.");
    return;
  }

  const keyboard = new InlineKeyboard();
  for (const product of products) {
    keyboard.text(`${product.title} - ${lamportsToSolString(product.priceLamports)} SOL`, `product:${product.id}`).row();
  }
  keyboard.text("Back", "menu");
  await ctx.reply("Choose a product:", { reply_markup: keyboard });
}

async function showProductDetail(ctx: Context, services: AppServices, productId: string) {
  const product = await services.repositories.getProduct(productId);
  if (!product || !product.active) {
    await ctx.reply("Product not found or inactive.");
    return;
  }

  await ctx.reply(formatProductUser(product), {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard().text("Buy", `buy:${product.id}`).row().text("Back", `type:${product.mediaType}`),
  });
}

async function createOrderAndSendPayment(ctx: Context, services: AppServices, productId: string) {
  await upsertTelegramUser(ctx, services);
  const userId = getTelegramUserId(ctx);
  if (!userId) return;

  const product = await services.repositories.getProduct(productId);
  if (!product || !product.active) {
    await ctx.reply("Product not found or inactive.");
    return;
  }

  const order = await services.orderService.createOrder({
    telegramUserId: userId,
    username: getUsername(ctx),
    product,
  });

  await sendPaymentPrompt(ctx, services, order);
}

async function sendPaymentPrompt(ctx: Context, services: AppServices, order: Order) {
  const url = services.paymentService.buildPaymentUrl(order);
  const keyboard = new InlineKeyboard().text("I have paid", `paid:${order.id}`);
  const caption = [
    services.paymentService.buildPaymentText(order),
    "",
    "Scan the QR code with your Solana wallet, or copy this Solana Pay URI into your wallet:",
    url,
  ].join("\n");

  try {
    const qr = await QRCode.toBuffer(url, { type: "png", width: 512, margin: 2 });
    await ctx.replyWithPhoto(new InputFile(qr, "payment-qr.png"), {
      caption,
      reply_markup: keyboard,
    });
  } catch (error) {
    console.error("Failed to send payment QR", error);
    await ctx.reply(caption, {
      reply_markup: keyboard,
      link_preview_options: { is_disabled: true },
    });
  }
}

async function handlePaidButton(ctx: Context, services: AppServices, orderId: string) {
  const order = await services.repositories.getOrder(orderId);
  if (!order) {
    await ctx.reply("Order not found.");
    return;
  }

  const userId = getTelegramUserId(ctx);
  if (order.telegramUserId !== userId && !isAdminId(userId, services)) {
    await ctx.reply("This order belongs to another user.");
    return;
  }

  await ctx.reply("Checking Solana blockchain confirmation now...");
  const outcome = await services.paymentService.checkOrder(order);

  if (outcome.kind === "paid") {
    await ctx.reply("Payment confirmed. Delivering your media now.");
    await services.deliveryService.deliverOrder(servicesBotFromContext(ctx), order.id);
    return;
  }

  if (outcome.kind === "partial") {
    await ctx.reply(
      [
        "Partial payment received.",
        `Remaining: ${lamportsToSolString(outcome.remainingLamports)} SOL`,
        "",
        outcome.paymentUrl,
      ].join("\n"),
      { link_preview_options: { is_disabled: true } },
    );
    return;
  }

  if (outcome.kind === "manual_review" || outcome.kind === "already_processed") {
    await ctx.reply("This payment needs manual review. Support/admin has been notified.");
    await notifyAdmins(servicesBotFromContext(ctx), services.config, `Order <code>${order.id}</code> needs manual review.`);
    return;
  }

  if (outcome.kind === "expired") {
    await ctx.reply("This order has expired. Please create a new order.");
    return;
  }

  await ctx.reply("No finalized matching payment found yet. If you paid manually without the generated reference, open /support.");
}

async function recheckOrderFromAdmin(ctx: Context, services: AppServices, orderId: string) {
  const order = await services.repositories.getOrder(orderId);
  if (!order) {
    await ctx.reply("Order not found.");
    return;
  }

  const outcome = await services.paymentService.checkOrder(order);
  if (outcome.kind === "paid") {
    const result = await services.deliveryService.deliverOrder(servicesBotFromContext(ctx), orderId);
    await ctx.reply(`Payment confirmed. Delivery result: ${result}`);
    return;
  }

  await ctx.reply(`Recheck result: ${outcome.kind}`);
}

async function continueProductDraft(
  ctx: Context,
  services: AppServices,
  productDrafts: Map<string, ProductDraft>,
  draft: ProductDraft,
) {
  const adminId = getTelegramUserId(ctx);
  if (!adminId) return;

  if (draft.step === "media") {
    const media = extractUploadedMedia(ctx);
    if (!media) {
      await ctx.reply("Please upload a photo, video, or document.");
      return;
    }
    productDrafts.set(adminId, {
      ...draft,
      step: "title",
      mediaType: media.mediaType,
      telegramFileId: media.fileId,
    });
    await ctx.reply("Send the product title.");
    return;
  }

  const text = ctx.message?.text?.trim();
  if (!text) {
    await ctx.reply("Please send text for this field.");
    return;
  }

  if (draft.step === "title") {
    productDrafts.set(adminId, { ...draft, step: "description", title: text });
    await ctx.reply("Send the product description.");
    return;
  }

  if (draft.step === "description") {
    productDrafts.set(adminId, { ...draft, step: "price", description: text });
    await ctx.reply("Send the price in SOL, for example: 0.05");
    return;
  }

  if (draft.step === "price") {
    try {
      const priceLamports = parseSolToLamports(text);
      productDrafts.set(adminId, { ...draft, step: "what_you_get", priceLamports });
      await ctx.reply("Send the 'what you will get' text.");
    } catch (error) {
      await ctx.reply(error instanceof Error ? error.message : "Invalid price.");
    }
    return;
  }

  const product = await services.repositories.createProduct({
    title: draft.title ?? "Untitled",
    description: draft.description ?? "",
    mediaType: draft.mediaType ?? "document",
    priceLamports: draft.priceLamports ?? 1n,
    whatYouGet: text,
    telegramFileId: draft.telegramFileId ?? "",
  });
  productDrafts.delete(adminId);
  await recordAdmin(ctx, services, "create_product", "product", product.id);
  await ctx.reply(`Product created: ${product.id}`);
}

async function continueSupportDraft(
  ctx: Context,
  services: AppServices,
  supportDrafts: Map<string, SupportDraft>,
  draft: SupportDraft,
) {
  const userId = getTelegramUserId(ctx);
  if (!userId) return;

  if (draft.step === "order") {
    const text = ctx.message?.text?.trim();
    if (!text) {
      await ctx.reply("Send an order ID or product name.");
      return;
    }
    supportDrafts.set(userId, {
      ...draft,
      step: "tx",
      orderId: text.toUpperCase().startsWith("ORD-") ? text : null,
      productHint: text.toUpperCase().startsWith("ORD-") ? null : text,
    });
    await ctx.reply("Send the Solana transaction signature or Solscan transaction link.");
    return;
  }

  if (draft.step === "tx") {
    const text = ctx.message?.text?.trim();
    if (!text) {
      await ctx.reply("Send the transaction signature or Solscan transaction link.");
      return;
    }
    supportDrafts.set(userId, { ...draft, step: "screenshot", txSignature: extractSolanaSignature(text) });
    await ctx.reply("Upload a payment screenshot as a photo or document. Send 'skip' if you do not have one.");
    return;
  }

  if (draft.step === "screenshot") {
    const text = ctx.message?.text?.trim().toLowerCase();
    const media = extractUploadedMedia(ctx);
    if (!media && text !== "skip") {
      await ctx.reply("Upload a screenshot or send 'skip'.");
      return;
    }
    supportDrafts.set(userId, { ...draft, step: "reason", screenshotFileId: media?.fileId ?? null });
    await ctx.reply("Send the reason/details for this support request.");
    return;
  }

  const reason = ctx.message?.text?.trim();
  if (!reason) {
    await ctx.reply("Send the reason/details as text.");
    return;
  }

  await upsertTelegramUser(ctx, services);
  const ticket = await services.repositories.createSupportTicket({
    telegramUserId: userId,
    username: getUsername(ctx),
    orderId: draft.orderId ?? null,
    productHint: draft.productHint ?? null,
    txSignature: draft.txSignature ?? null,
    screenshotFileId: draft.screenshotFileId ?? null,
    reason,
  });
  supportDrafts.delete(userId);

  await ctx.reply(`Support ticket created: ${ticket.id}`);
  await notifyAdmins(
    servicesBotFromContext(ctx),
    services.config,
    `New support ticket <code>${ticket.id}</code> from <code>${userId}</code>.`,
  );
}

async function sendOrderAdminView(ctx: Context, services: AppServices, orderId: string) {
  const row = await services.repositories.getOrderWithProduct(orderId);
  if (!row) {
    await ctx.reply("Order not found.");
    return;
  }

  const keyboard = new InlineKeyboard()
    .text("Recheck Payment", `admin:recheck:${row.order.id}`)
    .text("Resend Media", `admin:resend:${row.order.id}`)
    .row()
    .text("Manual Review", `admin:status:${row.order.id}:manual_review`)
    .text("Mark Refunded", `admin:status:${row.order.id}:refunded`)
    .row()
    .text("Add Note", `admin:add_note:${row.order.id}`);

  await ctx.reply(formatOrderAdmin(row.order, row.product), {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: keyboard,
  });
}

async function sendTicketAdminView(ctx: Context, ticket: SupportTicket) {
  const keyboard = new InlineKeyboard()
    .text("Resolved", `ticket:status:${ticket.id}:resolved`)
    .text("Refunded", `ticket:status:${ticket.id}:refunded`)
    .row()
    .text("Rejected", `ticket:status:${ticket.id}:rejected`)
    .text("Need Info", `ticket:status:${ticket.id}:needs_more_info`);

  await ctx.reply(formatTicketAdmin(ticket), {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: keyboard,
  });
}

async function upsertTelegramUser(ctx: Context, services: AppServices) {
  const userId = getTelegramUserId(ctx);
  if (!userId) return;
  await services.repositories.upsertUser({
    id: userId,
    username: getUsername(ctx),
    displayName: getDisplayName(ctx),
  });
}

async function requireAdmin(ctx: Context, services: AppServices): Promise<boolean> {
  const userId = getTelegramUserId(ctx);
  if (isAdminId(userId, services)) return true;
  await ctx.reply("Admin access required.");
  return false;
}

function isAdminId(userId: string | null, services: AppServices): boolean {
  return !!userId && services.config.adminTelegramIds.includes(userId);
}

async function recordAdmin(
  ctx: Context,
  services: AppServices,
  action: string,
  targetType: string,
  targetId: string,
  metadata?: Record<string, unknown>,
) {
  const adminId = getTelegramUserId(ctx);
  if (!adminId) return;
  const auditInput = {
    adminTelegramId: adminId,
    action,
    targetType,
    targetId,
    ...(metadata ? { metadata } : {}),
  };
  await services.repositories.recordAdminAction(auditInput);
}

function extractUploadedMedia(ctx: Context): UploadedMedia | null {
  const message = ctx.message as
    | {
        photo?: Array<{ file_id: string }>;
        video?: { file_id: string };
        document?: { file_id: string };
      }
    | undefined;

  const photo = message?.photo?.at(-1);
  if (photo) return { mediaType: "photo", fileId: photo.file_id };
  if (message?.video) return { mediaType: "video", fileId: message.video.file_id };
  if (message?.document) return { mediaType: "document", fileId: message.document.file_id };
  return null;
}

function buildProductPatch(field: string, value: string) {
  if (field === "title") return { title: value };
  if (field === "description") return { description: value };
  if (field === "what") return { whatYouGet: value };
  if (field === "active") return { active: value === "true" || value === "yes" || value === "1" };
  if (field === "price") return { priceLamports: parseSolToLamports(value) };
  return null;
}

function formatProductUser(product: Product): string {
  return [
    `<b>${escapeHtml(product.title)}</b>`,
    "",
    escapeHtml(product.description),
    "",
    `<b>Price:</b> ${lamportsToSolString(product.priceLamports)} SOL`,
    `<b>Type:</b> ${escapeHtml(labelForMediaType(product.mediaType))}`,
    "",
    `<b>What you get:</b>`,
    escapeHtml(product.whatYouGet),
  ].join("\n");
}

function formatProductAdmin(product: Product): string {
  return [
    `<b>${escapeHtml(product.title)}</b>`,
    `<b>ID:</b> <code>${escapeHtml(product.id)}</code>`,
    `<b>Status:</b> ${product.active ? "active" : "inactive"}`,
    `<b>Type:</b> ${escapeHtml(product.mediaType)}`,
    `<b>Price:</b> ${lamportsToSolString(product.priceLamports)} SOL`,
  ].join("\n");
}

function formatOrderAdmin(order: Order, product: Product): string {
  const remaining = getRemainingLamports(order.expectedAmountLamports, order.receivedAmountLamports);
  const txLink = order.txSignature ? solscanLink(order.txSignature) : "none";
  return [
    `<b>Order</b> <code>${escapeHtml(order.id)}</code>`,
    `<b>Status:</b> ${escapeHtml(order.status)}`,
    `<b>User:</b> <code>${escapeHtml(order.telegramUserId)}</code>${order.username ? ` @${escapeHtml(order.username)}` : ""}`,
    `<b>Product:</b> ${escapeHtml(product.title)} (<code>${escapeHtml(product.id)}</code>)`,
    `<b>Expected:</b> ${lamportsToSolString(order.expectedAmountLamports)} SOL`,
    `<b>Received:</b> ${lamportsToSolString(order.receivedAmountLamports)} SOL`,
    `<b>Remaining:</b> ${lamportsToSolString(remaining)} SOL`,
    `<b>Recipient:</b> <code>${escapeHtml(order.recipientWallet)}</code>`,
    `<b>Reference:</b> <code>${escapeHtml(order.paymentReference)}</code>`,
    `<b>TX:</b> ${txLink}`,
    `<b>Expires:</b> ${order.expiresAt.toISOString()}`,
    `<b>Paid:</b> ${order.paidAt?.toISOString() ?? "no"}`,
    `<b>Delivered:</b> ${order.deliveredAt?.toISOString() ?? "no"}`,
    `<b>Note:</b> ${escapeHtml(order.adminNote ?? "none")}`,
  ].join("\n");
}

function formatTicketAdmin(ticket: SupportTicket): string {
  const tx = ticket.txSignature ? solscanLink(ticket.txSignature) : "none";
  return [
    `<b>Support Ticket</b> <code>${escapeHtml(ticket.id)}</code>`,
    `<b>Status:</b> ${escapeHtml(ticket.status)}`,
    `<b>User:</b> <code>${escapeHtml(ticket.telegramUserId)}</code>${ticket.username ? ` @${escapeHtml(ticket.username)}` : ""}`,
    `<b>Order:</b> ${escapeHtml(ticket.orderId ?? "none")}`,
    `<b>Product:</b> ${escapeHtml(ticket.productHint ?? "none")}`,
    `<b>TX:</b> ${tx}`,
    `<b>Reason:</b> ${escapeHtml(ticket.reason)}`,
    `<b>Admin note:</b> ${escapeHtml(ticket.adminNote ?? "none")}`,
  ].join("\n");
}

function adminHelp(): string {
  return [
    "<b>Admin commands</b>",
    "/addproduct - upload a new product",
    "/products - list and activate/deactivate products",
    "/editproduct &lt;id&gt; &lt;title|description|price|what|active&gt; &lt;value&gt;",
    "/order &lt;order_id&gt; - view order and actions",
    "/note &lt;order_id&gt; &lt;note&gt; - add order note",
    "/tickets - list open support tickets",
    "/ticket &lt;ticket_id&gt; - view support ticket",
  ].join("\n");
}

function startMessage(services: AppServices): string {
  return [
    `<b>${escapeHtml(services.config.storeLabel)}</b>`,
    "",
    "Buy photos, videos, and files with native SOL.",
    "",
    "How it works:",
    "1. Choose a media product.",
    "2. Pay using the Solana link or QR code generated for your order.",
    "3. The bot watches Solana for your unique order reference.",
    "4. After finalized confirmation, your media is delivered automatically.",
    "",
    "Manual wallet transfers without the generated reference cannot be auto-matched. Use Refund / Support if you need help with a manual payment.",
  ].join("\n");
}

function labelForMediaType(type: string): string {
  if (type === "photo") return "Photos";
  if (type === "video") return "Videos";
  return "Files";
}

function solscanLink(signature: string): string {
  return `<a href="https://solscan.io/tx/${escapeHtml(signature)}">${escapeHtml(signature)}</a>`;
}

function servicesBotFromContext(ctx: Context): Bot {
  return { api: ctx.api } as unknown as Bot;
}
