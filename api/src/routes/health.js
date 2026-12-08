import { Router } from "express";
import { isMongoConnected } from "../config/db.js";
import { queueRedis } from "../config/redis.js";

const router = Router();

router.get("/", async (_req, res) => {
  const mongoOk = isMongoConnected();
  let redisOk = false;

  try {
    const pong = await queueRedis.ping();
    redisOk = pong === "PONG";
  } catch {
    redisOk = false;
  }

  const healthy = mongoOk && redisOk;
  return res.status(healthy ? 200 : 503).json({
    status: healthy ? "ok" : "degraded",
    mongodb: mongoOk ? "connected" : "disconnected",
    redis: redisOk ? "connected" : "disconnected",
  });
});

export default router;
