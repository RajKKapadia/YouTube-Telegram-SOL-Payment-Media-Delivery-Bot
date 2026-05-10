import "dotenv/config";
import { PublicKey, type Finality } from "@solana/web3.js";

export type SolanaNetwork = "mainnet-beta" | "devnet" | "testnet" | "localnet";

export interface AppConfig {
  botToken: string;
  adminTelegramIds: string[];
  databaseUrl: string;
  solanaRpcUrl: string;
  solanaRecipientWallet: string;
  solanaNetwork: SolanaNetwork;
  solanaConfirmation: Finality;
  orderExpiryMinutes: number;
  paymentPollIntervalMs: number;
  storeLabel: string;
  enableMockPayments: boolean;
}

function readRequired(name: string, fallbackName?: string): string {
  const value = process.env[name] ?? (fallbackName ? process.env[fallbackName] : undefined);
  if (!value || value.trim().length === 0) {
    const fallback = fallbackName ? ` or ${fallbackName}` : "";
    throw new Error(`Missing required environment variable ${name}${fallback}`);
  }
  return value.trim();
}

function readOptional(name: string, defaultValue: string): string {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : defaultValue;
}

function readPositiveInt(name: string, defaultValue: number): number {
  const raw = readOptional(name, String(defaultValue));
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

function readBoolean(name: string, defaultValue: boolean): boolean {
  const value = process.env[name];
  if (!value || value.trim().length === 0) return defaultValue;

  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;

  throw new Error(`${name} must be true or false`);
}

function readAdminIds(): string[] {
  return readRequired("ADMIN_TELEGRAM_IDS")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

function readNetwork(): SolanaNetwork {
  const value = readOptional("SOLANA_NETWORK", "devnet");
  if (value === "mainnet-beta" || value === "devnet" || value === "testnet" || value === "localnet") {
    return value;
  }
  throw new Error("SOLANA_NETWORK must be one of mainnet-beta, devnet, testnet, or localnet");
}

function readCommitment(): Finality {
  const value = readOptional("SOLANA_CONFIRMATION", "finalized");
  if (value === "confirmed" || value === "finalized") {
    return value;
  }
  throw new Error("SOLANA_CONFIRMATION must be confirmed or finalized");
}

export function loadConfig(): AppConfig {
  const recipientWallet = readRequired("SOLANA_RECIPIENT_WALLET");
  try {
    new PublicKey(recipientWallet);
  } catch {
    throw new Error("SOLANA_RECIPIENT_WALLET must be a valid Solana public key");
  }

  return {
    botToken: readRequired("BOT_TOKEN", "TELEGRAM_BOT_TOKEN"),
    adminTelegramIds: readAdminIds(),
    databaseUrl: readRequired("DATABASE_URL"),
    solanaRpcUrl: readRequired("SOLANA_RPC_URL"),
    solanaRecipientWallet: recipientWallet,
    solanaNetwork: readNetwork(),
    solanaConfirmation: readCommitment(),
    orderExpiryMinutes: readPositiveInt("ORDER_EXPIRY_MINUTES", 30),
    paymentPollIntervalMs: readPositiveInt("PAYMENT_POLL_INTERVAL_MS", 10_000),
    storeLabel: readOptional("STORE_LABEL", "Telegram Media Store"),
    enableMockPayments: readBoolean("ENABLE_MOCK_PAYMENTS", false),
  };
}
