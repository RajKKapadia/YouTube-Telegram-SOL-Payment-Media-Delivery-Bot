import { randomBytes } from "node:crypto";
import { loadConfig } from "../config.js";
import { createDatabase } from "../db/client.js";
import { createRepositories } from "../db/repositories.js";
import { getRemainingLamports, lamportsToSolString, parseSolToLamports } from "../utils/amounts.js";

interface Args {
  orderId: string;
  amountSol?: string;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig();

  if (!config.enableMockPayments) {
    throw new Error("ENABLE_MOCK_PAYMENTS must be true before mock payments can be queued");
  }

  const database = createDatabase(config.databaseUrl);
  const repositories = createRepositories(database.db);

  try {
    const order = await repositories.getOrder(args.orderId);
    if (!order) {
      throw new Error(`Order ${args.orderId} was not found`);
    }

    if (!["pending_payment", "partial_payment"].includes(order.status)) {
      throw new Error(`Order ${order.id} is ${order.status}; only pending or partial orders can receive mock payments`);
    }

    const remainingLamports = getRemainingLamports(order.expectedAmountLamports, order.receivedAmountLamports);
    if (remainingLamports === 0n) {
      throw new Error(`Order ${order.id} has no remaining amount due`);
    }

    const amountLamports = args.amountSol ? parseSolToLamports(args.amountSol) : remainingLamports;
    const mockPayment = await repositories.createMockPayment({
      orderId: order.id,
      amountLamports,
      txSignature: createMockSignature(order.id),
    });

    console.log(`Queued mock payment for ${order.id}`);
    console.log(`Amount: ${lamportsToSolString(amountLamports)} SOL`);
    console.log(`Mock signature: ${mockPayment.txSignature}`);
    console.log("The running bot worker, or the user's 'I have paid' button, will consume it through the normal delivery flow.");
  } finally {
    await database.close();
  }
}

function parseArgs(args: string[]): Args {
  const orderId = args.find((arg) => !arg.startsWith("--"));
  if (!orderId) {
    throw new Error("Usage: pnpm mock:payment <order_id> [--amount 0.05]");
  }

  const amountFlagIndex = args.findIndex((arg) => arg === "--amount");
  const inlineAmount = args.find((arg) => arg.startsWith("--amount="))?.split("=")[1];
  const amountSol = inlineAmount ?? (amountFlagIndex >= 0 ? args[amountFlagIndex + 1] : undefined);

  return {
    orderId,
    ...(amountSol ? { amountSol } : {}),
  };
}

function createMockSignature(orderId: string): string {
  const safeOrderId = orderId.replace(/[^A-Za-z0-9]/g, "");
  return `mock_${safeOrderId}_${Date.now()}_${randomBytes(6).toString("hex")}`;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
