import { randomBytes } from "node:crypto";

export function createId(prefix: string): string {
  return `${prefix}_${randomBytes(12).toString("hex")}`;
}

export function createOrderId(): string {
  return `ORD-${randomBytes(5).toString("hex").toUpperCase()}`;
}
