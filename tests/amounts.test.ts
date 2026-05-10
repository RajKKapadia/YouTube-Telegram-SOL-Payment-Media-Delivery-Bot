import { describe, expect, it } from "vitest";
import { getRemainingLamports, lamportsToSolString, parseSolToLamports } from "../src/utils/amounts.js";

describe("SOL amount utilities", () => {
  it("parses SOL strings exactly to lamports", () => {
    expect(parseSolToLamports("1")).toBe(1_000_000_000n);
    expect(parseSolToLamports("0.05")).toBe(50_000_000n);
    expect(parseSolToLamports("0.000000001")).toBe(1n);
  });

  it("formats lamports as SOL strings", () => {
    expect(lamportsToSolString(1_000_000_000n)).toBe("1");
    expect(lamportsToSolString(50_000_000n)).toBe("0.05");
    expect(lamportsToSolString(1n)).toBe("0.000000001");
  });

  it("returns zero when an order is fully paid or overpaid", () => {
    expect(getRemainingLamports(10n, 4n)).toBe(6n);
    expect(getRemainingLamports(10n, 10n)).toBe(0n);
    expect(getRemainingLamports(10n, 12n)).toBe(0n);
  });
});
