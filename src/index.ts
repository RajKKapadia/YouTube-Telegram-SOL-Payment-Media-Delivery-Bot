import { run } from "@grammyjs/runner";
import { loadConfig } from "./config.js";
import { createBot } from "./bot/createBot.js";
import { createDatabase } from "./db/client.js";
import { createRepositories } from "./db/repositories.js";
import { createAppServices } from "./services/appServices.js";
import { startPaymentWorker } from "./workers/paymentWorker.js";

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
const repositories = createRepositories(database.db);
const services = createAppServices(config, repositories);
const bot = createBot(services);
const stopPaymentWorker = startPaymentWorker(bot, services);
const runner = run(bot);

console.log("Telegram SOL payment bot started");

async function shutdown(signal: string) {
  console.log(`Received ${signal}, shutting down`);
  stopPaymentWorker();
  await runner.stop();
  await database.close();
  process.exit(0);
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
