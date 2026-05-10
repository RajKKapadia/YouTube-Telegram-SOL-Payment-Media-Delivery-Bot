const LAMPORTS_PER_SOL = 1_000_000_000n;

export function parseSolToLamports(input: string): bigint {
  const trimmed = input.trim();
  if (!/^\d+(\.\d{1,9})?$/.test(trimmed)) {
    throw new Error("SOL amount must be a positive number with up to 9 decimal places");
  }

  const [whole = "0", fractional = ""] = trimmed.split(".");
  const wholeLamports = BigInt(whole) * LAMPORTS_PER_SOL;
  const fractionalLamports = BigInt(fractional.padEnd(9, "0"));
  const total = wholeLamports + fractionalLamports;

  if (total <= 0n) {
    throw new Error("SOL amount must be greater than zero");
  }

  return total;
}

export function lamportsToSolString(lamports: bigint): string {
  const sign = lamports < 0n ? "-" : "";
  const absolute = lamports < 0n ? -lamports : lamports;
  const whole = absolute / LAMPORTS_PER_SOL;
  const fractional = absolute % LAMPORTS_PER_SOL;
  const fractionalText = fractional.toString().padStart(9, "0").replace(/0+$/, "");
  return `${sign}${whole.toString()}${fractionalText ? `.${fractionalText}` : ""}`;
}

export function getRemainingLamports(expected: bigint, received: bigint): bigint {
  const remaining = expected - received;
  return remaining > 0n ? remaining : 0n;
}
