import mongoose from "mongoose";
import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";
import { queueRedis } from "./config/redis.js";
import { extractFactsQueue } from "./queues/extractFactsQueue.js";
import { startExtractFactsWorker } from "./workers/extractFactsWorker.js";
import app from "./app.js";

async function start() {
  await connectDB();

  const worker = startExtractFactsWorker();
  const server = app.listen(env.PORT, () => {
    console.log(`API server listening on http://localhost:${env.PORT}`);
  });

  const shutdown = async (signal) => {
    console.log(`Received ${signal}, shutting down...`);
    server.closeAllConnections?.();
    server.close(async () => {
      await worker.close().catch(() => {});
      await extractFactsQueue.close().catch(() => {});
      if (queueRedis.status !== "end") {
        await queueRedis.quit().catch(() => {});
      }
      await mongoose.disconnect().catch(() => {});
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch((err) => {
  console.error("Failed to start API server:", err.message);
  process.exit(1);
});
