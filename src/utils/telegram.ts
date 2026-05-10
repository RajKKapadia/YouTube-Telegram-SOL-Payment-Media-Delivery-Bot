import type { Context } from "grammy";

export function getTelegramUserId(ctx: Context): string | null {
  return ctx.from?.id ? String(ctx.from.id) : null;
}

export function getUsername(ctx: Context): string | null {
  return ctx.from?.username ?? null;
}

export function getDisplayName(ctx: Context): string | null {
  if (!ctx.from) return null;
  return [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ") || null;
}

export function escapeHtml(value: string | null | undefined): string {
  return (value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function extractSolanaSignature(input: string): string {
  const trimmed = input.trim();
  const solscanMatch = trimmed.match(/solscan\.io\/tx\/([1-9A-HJ-NP-Za-km-z]+)/);
  return solscanMatch?.[1] ?? trimmed;
}
