import { Connection, Keypair, PublicKey, type Finality, type ParsedInstruction } from "@solana/web3.js";
import { lamportsToSolString } from "../utils/amounts.js";

export interface PaymentRequestInput {
  recipientWallet: string;
  amountLamports: bigint;
  reference: string;
  label: string;
  message: string;
  memo: string;
}

export interface ValidationInput {
  connection: Connection;
  commitment: Finality;
  recipientWallet: string;
  reference: string;
  expectedLamports: bigint;
}

export type PaymentValidationResult =
  | { kind: "not_found" }
  | {
      kind: "valid";
      signature: string;
      receivedLamports: bigint;
      confirmationStatus: string;
      metadata: Record<string, unknown>;
    }
  | {
      kind: "underpaid";
      signature: string;
      receivedLamports: bigint;
      confirmationStatus: string;
      metadata: Record<string, unknown>;
    }
  | {
      kind: "invalid";
      signature: string;
      reason: string;
      receivedLamports: bigint;
      confirmationStatus: string;
      metadata: Record<string, unknown>;
    };

interface NativeTransfer {
  destination: string;
  lamports: bigint;
}

export function createPaymentReference(): string {
  return Keypair.generate().publicKey.toBase58();
}

export function createSolanaPayUrl(input: PaymentRequestInput): string {
  new PublicKey(input.recipientWallet);
  new PublicKey(input.reference);

  const params = new URLSearchParams({
    amount: lamportsToSolString(input.amountLamports),
    reference: input.reference,
    label: input.label,
    message: input.message,
    memo: input.memo,
  });

  return `solana:${input.recipientWallet}?${params.toString()}`;
}

export async function validateSolPayment(input: ValidationInput): Promise<PaymentValidationResult> {
  const reference = new PublicKey(input.reference);
  const recipient = new PublicKey(input.recipientWallet).toBase58();
  const signatures = await input.connection.getSignaturesForAddress(
    reference,
    { limit: 20 },
    input.commitment,
  );

  if (signatures.length === 0) {
    return { kind: "not_found" };
  }

  for (const signatureInfo of signatures) {
    const signature = signatureInfo.signature;
    const status = await input.connection.getSignatureStatuses([signature], {
      searchTransactionHistory: true,
    });
    const signatureStatus = status.value[0];
    const confirmationStatus = signatureStatus?.confirmationStatus ?? signatureInfo.confirmationStatus ?? "unknown";

    if (signatureStatus?.err || signatureInfo.err) continue;

    if (!commitmentSatisfied(confirmationStatus, input.commitment)) {
      continue;
    }

    const transaction = await input.connection.getParsedTransaction(signature, {
      commitment: input.commitment,
      maxSupportedTransactionVersion: 0,
    });

    if (!transaction) {
      continue;
    }

    if (transaction.meta?.err) continue;

    if (!transactionHasReference(transaction.transaction.message.accountKeys, input.reference)) {
      return invalid(signature, "missing_reference", 0n, confirmationStatus, input);
    }

    const receivedLamports = extractNativeTransfers(transaction.transaction.message.instructions)
      .filter((transfer) => transfer.destination === recipient)
      .reduce((sum, transfer) => sum + transfer.lamports, 0n);

    const metadata = {
      signature,
      slot: transaction.slot,
      reference: input.reference,
      recipient,
      expectedLamports: input.expectedLamports.toString(),
      receivedLamports: receivedLamports.toString(),
      confirmationStatus,
    };

    if (receivedLamports <= 0n) {
      return { kind: "invalid", signature, reason: "recipient_not_paid", receivedLamports, confirmationStatus, metadata };
    }

    if (receivedLamports < input.expectedLamports) {
      return { kind: "underpaid", signature, receivedLamports, confirmationStatus, metadata };
    }

    return { kind: "valid", signature, receivedLamports, confirmationStatus, metadata };
  }

  return { kind: "not_found" };
}

function commitmentSatisfied(actual: string, required: Finality): boolean {
  if (required === "finalized") return actual === "finalized";
  if (required === "confirmed") return actual === "confirmed" || actual === "finalized";
  return true;
}

function transactionHasReference(accountKeys: unknown[], reference: string): boolean {
  return accountKeys.some((accountKey) => {
    const key = accountKey as { pubkey?: { toBase58?: () => string } | string };
    if (typeof key.pubkey === "string") return key.pubkey === reference;
    return key.pubkey?.toBase58?.() === reference;
  });
}

function extractNativeTransfers(instructions: unknown[]): NativeTransfer[] {
  const transfers: NativeTransfer[] = [];

  for (const instruction of instructions) {
    const parsedInstruction = instruction as ParsedInstruction;
    if (parsedInstruction.program !== "system") continue;
    if (parsedInstruction.parsed?.type !== "transfer") continue;

    const info = parsedInstruction.parsed.info as {
      destination?: string;
      lamports?: number | string;
    };

    if (!info.destination || info.lamports === undefined) continue;
    transfers.push({
      destination: info.destination,
      lamports: BigInt(info.lamports),
    });
  }

  return transfers;
}

function invalid(
  signature: string,
  reason: string,
  receivedLamports: bigint,
  confirmationStatus: string,
  input: ValidationInput,
): PaymentValidationResult {
  return {
    kind: "invalid",
    signature,
    reason,
    receivedLamports,
    confirmationStatus,
    metadata: {
      signature,
      reason,
      reference: input.reference,
      recipient: input.recipientWallet,
      expectedLamports: input.expectedLamports.toString(),
      receivedLamports: receivedLamports.toString(),
      confirmationStatus,
    },
  };
}
