# Telegram SOL Payment Media Delivery Bot

TypeScript Telegram bot for selling media files with native SOL payments.

## Features

- Telegram user storefront with product list, SOL payment link, QR code, and paid media delivery.
- Unique Solana Pay reference per order so payments are matched on-chain.
- Native SOL-only validation against your public recipient wallet.
- Telegram-only admin tools for product upload, order lookup, resend, manual review, notes, and support tickets.
- PostgreSQL persistence through Drizzle ORM.
- Manual refund/support workflow. The bot never needs a private key.

## Setup

1. Install dependencies:

   ```sh
   pnpm install
   ```

2. Create `.env` from `.env.example` and fill in your values.

3. Generate and run migrations:

   ```sh
   pnpm db:generate
   pnpm db:migrate
   ```

4. Start in development:

   ```sh
   pnpm dev
   ```

## Required Environment

- `BOT_TOKEN`: Telegram bot token from BotFather.
- `ADMIN_TELEGRAM_IDS`: comma-separated Telegram user IDs that can use admin commands.
- `DATABASE_URL`: PostgreSQL connection string.
- `SOLANA_RPC_URL`: Solana RPC endpoint.
- `SOLANA_RECIPIENT_WALLET`: your public Solana wallet address.
- `SOLANA_NETWORK`: `devnet`, `testnet`, `mainnet-beta`, or `localnet`.
- `SOLANA_CONFIRMATION`: `finalized` by default.
- `ENABLE_MOCK_PAYMENTS`: set to `true` only in development when testing with mock payments.

## Important Payment Notes

Users must pay through the bot-generated Solana Pay link or QR code. Manual transfers directly to your wallet do not include the order reference, so they are routed through support/manual review.

## Local Test Helpers

Seed two dummy photo products:

```sh
pnpm seed:dummy-products
```

This script generates placeholder PNG images, sends them to the first admin in `ADMIN_TELEGRAM_IDS`, stores the returned Telegram `file_id`, and creates active test products in PostgreSQL. The admin must start the bot once before Telegram allows the bot to send the seed images.

Mock a payment for an order:

```sh
ENABLE_MOCK_PAYMENTS=true pnpm mock:payment ORD-123ABC
```

The script queues a fake payment for the order's remaining amount. The running payment worker, or the user's `I have paid` button, consumes that queued mock payment through the same delivery path as a real Solana confirmation.

To test underpayment handling:

```sh
ENABLE_MOCK_PAYMENTS=true pnpm mock:payment ORD-123ABC --amount 0.001
```

Keep `ENABLE_MOCK_PAYMENTS=false` outside local/dev testing.
