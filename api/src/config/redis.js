import Redis from "ioredis";
import { env } from "./env.js";

/**
 * Create an ioredis connection compatible with BullMQ and rediss:// TLS URLs.
 */
export function createRedisConnection() {
  if (!env.REDIS_URL) {
    throw new Error("REDIS_URL is not defined in api/.env");
  }

  const options = {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };

  if (env.REDIS_URL.startsWith("rediss://")) {
    options.tls = {};
  }

  const client = new Redis(env.REDIS_URL, options);
  client.on("error", (err) => {
    console.error("Redis connection error:", err.message);
  });

  return client;
}

export const queueRedis = createRedisConnection();
