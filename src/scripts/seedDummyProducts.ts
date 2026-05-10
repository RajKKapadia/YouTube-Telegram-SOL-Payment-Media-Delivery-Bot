import { deflateSync } from "node:zlib";
import { Bot, InputFile } from "grammy";
import { loadConfig } from "../config.js";
import { createDatabase } from "../db/client.js";
import { createRepositories } from "../db/repositories.js";
import { parseSolToLamports } from "../utils/amounts.js";

interface DummyProduct {
  title: string;
  description: string;
  whatYouGet: string;
  priceSol: string;
  fileName: string;
  colors: {
    background: [number, number, number];
    accent: [number, number, number];
  };
}

const dummyProducts: DummyProduct[] = [
  {
    title: "Sample Photo Pack",
    description: "Dummy photo product for testing the SOL payment and delivery flow.",
    whatYouGet: "One generated placeholder image delivered by Telegram after payment confirmation.",
    priceSol: "0.01",
    fileName: "sample-photo-pack.png",
    colors: {
      background: [26, 92, 255],
      accent: [255, 214, 10],
    },
  },
  {
    title: "Sample Art Drop",
    description: "Second dummy image product for testing product selection and order creation.",
    whatYouGet: "One generated test image with a different color pattern.",
    priceSol: "0.015",
    fileName: "sample-art-drop.png",
    colors: {
      background: [18, 155, 129],
      accent: [255, 92, 92],
    },
  },
];

async function main() {
  const config = loadConfig();
  const adminId = config.adminTelegramIds[0];
  if (!adminId) {
    throw new Error("ADMIN_TELEGRAM_IDS must contain at least one admin ID");
  }

  const bot = new Bot(config.botToken);
  const database = createDatabase(config.databaseUrl);
  const repositories = createRepositories(database.db);

  try {
    for (const product of dummyProducts) {
      const image = createDummyPng(640, 360, product.colors.background, product.colors.accent);
      const sent = await bot.api.sendPhoto(adminId, new InputFile(image, product.fileName), {
        caption: `Seed image for ${product.title}`,
      });
      const fileId = sent.photo.at(-1)?.file_id;
      if (!fileId) {
        throw new Error(`Telegram did not return a photo file_id for ${product.title}`);
      }

      const created = await repositories.createProduct({
        title: product.title,
        description: product.description,
        whatYouGet: product.whatYouGet,
        mediaType: "photo",
        priceLamports: parseSolToLamports(product.priceSol),
        telegramFileId: fileId,
      });

      console.log(`Created ${created.title}: ${created.id}`);
    }
  } finally {
    await database.close();
  }
}

function createDummyPng(
  width: number,
  height: number,
  background: [number, number, number],
  accent: [number, number, number],
): Buffer {
  const bytesPerPixel = 3;
  const rowLength = 1 + width * bytesPerPixel;
  const raw = Buffer.alloc(rowLength * height);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowLength;
    raw[rowStart] = 0;

    for (let x = 0; x < width; x += 1) {
      const offset = rowStart + 1 + x * bytesPerPixel;
      const stripe = Math.floor((x + y) / 32) % 2 === 0;
      const circle = (x - width / 2) ** 2 + (y - height / 2) ** 2 < (height / 3) ** 2;
      const color = stripe || circle ? accent : background;

      raw[offset] = color[0];
      raw[offset + 1] = color[1];
      raw[offset + 2] = color[2];
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    createChunk("IHDR", ihdr),
    createChunk("IDAT", deflateSync(raw)),
    createChunk("IEND", Buffer.alloc(0)),
  ]);
}

function createChunk(type: string, data: Buffer): Buffer {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);

  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);

  return Buffer.concat([length, typeBuffer, data, crc]);
}

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
