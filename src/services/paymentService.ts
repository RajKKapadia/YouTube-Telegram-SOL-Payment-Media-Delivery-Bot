import { Connection } from "@solana/web3.js";
import type { AppConfig } from "../config.js";
import type { Order } from "../db/schema.js";
import type { Repositories } from "../db/repositories.js";
import { getRemainingLamports, lamportsToSolString } from "../utils/amounts.js";
import { createPaymentReference, createSolanaPayUrl, validateSolPayment } from "../payments/solanaPay.js";

export type PaymentCheckOutcome =
  | { kind: "not_found"; order: Order }
  | { kind: "expired"; order: Order }
  | { kind: "already_processed"; order: Order; signature: string }
  | { kind: "paid"; order: Order; signature: string; receivedLamports: bigint }
  | { kind: "partial"; order: Order; signature: string; receivedLamports: bigint; remainingLamports: bigint; paymentUrl: string }
  | { kind: "manual_review"; order: Order; signature: string; reason: string };

export class PaymentService {
  private readonly connection: Connection;

  constructor(
    private readonly config: AppConfig,
    private readonly repositories: Repositories,
  ) {
    this.connection = new Connection(config.solanaRpcUrl, config.solanaConfirmation);
  }

  buildPaymentUrl(order: Order, amountLamports = getRemainingLamports(order.expectedAmountLamports, order.receivedAmountLamports)): string {
    return createSolanaPayUrl({
      recipientWallet: order.recipientWallet,
      amountLamports,
      reference: order.paymentReference,
      label: this.config.storeLabel,
      message: `Payment for ${order.id}`,
      memo: order.memo,
    });
  }

  buildPaymentText(order: Order): string {
    const remaining = getRemainingLamports(order.expectedAmountLamports, order.receivedAmountLamports);
    return [
      `Order: ${order.id}`,
      `Amount due: ${lamportsToSolString(remaining)} SOL`,
      `Recipient: ${order.recipientWallet}`,
      `Reference: ${order.paymentReference}`,
      "",
      "Pay with the generated Solana link or QR. Manual transfers without this reference cannot be auto-matched.",
    ].join("\n");
  }

  async checkOrder(order: Order): Promise<PaymentCheckOutcome> {
    const now = new Date();
    if (order.expiresAt <= now) {
      const expired = await this.repositories.setOrderStatus(order.id, "expired");
      return { kind: "expired", order: expired ?? order };
    }

    const remaining = getRemainingLamports(order.expectedAmountLamports, order.receivedAmountLamports);
    if (remaining === 0n) {
      return { kind: "paid", order, signature: order.txSignature ?? "", receivedLamports: order.receivedAmountLamports };
    }

    if (this.config.enableMockPayments) {
      const mockOutcome = await this.consumeMockPayment(order, remaining);
      if (mockOutcome) return mockOutcome;
    }

    const validation = await validateSolPayment({
      connection: this.connection,
      commitment: this.config.solanaConfirmation,
      recipientWallet: order.recipientWallet,
      reference: order.paymentReference,
      expectedLamports: remaining,
    });

    if (validation.kind === "not_found") {
      return { kind: "not_found", order };
    }

    const existingPayment = await this.repositories.getPaymentBySignature(validation.signature);
    if (existingPayment) {
      const manualOrder = await this.repositories.setOrderStatus(order.id, "manual_review");
      return {
        kind: "already_processed",
        order: manualOrder ?? order,
        signature: validation.signature,
      };
    }

    if (validation.kind === "invalid") {
      await this.repositories.recordPayment({
        orderId: order.id,
        txSignature: validation.signature,
        amountLamports: validation.receivedLamports,
        confirmationStatus: validation.confirmationStatus,
        validationStatus: validation.reason,
        metadata: validation.metadata,
      });
      const manualOrder = await this.repositories.setOrderStatus(order.id, "manual_review");
      return {
        kind: "manual_review",
        order: manualOrder ?? order,
        signature: validation.signature,
        reason: validation.reason,
      };
    }

    await this.repositories.recordPayment({
      orderId: order.id,
      txSignature: validation.signature,
      amountLamports: validation.receivedLamports,
      confirmationStatus: validation.confirmationStatus,
      validationStatus: validation.kind,
      metadata: validation.metadata,
    });

    const totalReceived = order.receivedAmountLamports + validation.receivedLamports;

    if (validation.kind === "underpaid") {
      const newReference = createPaymentReference();
      const partialOrder = await this.repositories.markOrderPartial(order.id, totalReceived, newReference);
      const updatedOrder = partialOrder ?? order;
      const remainingAfterPartial = getRemainingLamports(updatedOrder.expectedAmountLamports, updatedOrder.receivedAmountLamports);
      return {
        kind: "partial",
        order: updatedOrder,
        signature: validation.signature,
        receivedLamports: validation.receivedLamports,
        remainingLamports: remainingAfterPartial,
        paymentUrl: this.buildPaymentUrl(updatedOrder, remainingAfterPartial),
      };
    }

    const paidOrder = await this.repositories.markOrderPaid(order.id, totalReceived, validation.signature);
    return {
      kind: "paid",
      order: paidOrder ?? order,
      signature: validation.signature,
      receivedLamports: validation.receivedLamports,
    };
  }

  private async consumeMockPayment(order: Order, remainingLamports: bigint): Promise<PaymentCheckOutcome | null> {
    const mockPayment = await this.repositories.consumeMockPayment(order.id);
    if (!mockPayment) return null;

    const existingPayment = await this.repositories.getPaymentBySignature(mockPayment.txSignature);
    if (existingPayment) {
      const manualOrder = await this.repositories.setOrderStatus(order.id, "manual_review");
      return {
        kind: "already_processed",
        order: manualOrder ?? order,
        signature: mockPayment.txSignature,
      };
    }

    const totalReceived = order.receivedAmountLamports + mockPayment.amountLamports;
    const metadata = {
      mock: true,
      orderId: order.id,
      reference: order.paymentReference,
      recipient: order.recipientWallet,
      expectedLamports: remainingLamports.toString(),
      receivedLamports: mockPayment.amountLamports.toString(),
      txSignature: mockPayment.txSignature,
    };

    await this.repositories.recordPayment({
      orderId: order.id,
      txSignature: mockPayment.txSignature,
      amountLamports: mockPayment.amountLamports,
      confirmationStatus: this.config.solanaConfirmation,
      validationStatus: mockPayment.amountLamports < remainingLamports ? "mock_underpaid" : "mock_paid",
      metadata,
    });

    if (mockPayment.amountLamports < remainingLamports) {
      const newReference = createPaymentReference();
      const partialOrder = await this.repositories.markOrderPartial(order.id, totalReceived, newReference);
      const updatedOrder = partialOrder ?? order;
      const remainingAfterPartial = getRemainingLamports(updatedOrder.expectedAmountLamports, updatedOrder.receivedAmountLamports);
      return {
        kind: "partial",
        order: updatedOrder,
        signature: mockPayment.txSignature,
        receivedLamports: mockPayment.amountLamports,
        remainingLamports: remainingAfterPartial,
        paymentUrl: this.buildPaymentUrl(updatedOrder, remainingAfterPartial),
      };
    }

    const paidOrder = await this.repositories.markOrderPaid(order.id, totalReceived, mockPayment.txSignature);
    return {
      kind: "paid",
      order: paidOrder ?? order,
      signature: mockPayment.txSignature,
      receivedLamports: mockPayment.amountLamports,
    };
  }
}
