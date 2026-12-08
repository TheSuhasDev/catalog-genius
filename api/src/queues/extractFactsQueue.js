import { Queue } from "bullmq";
import { queueRedis } from "../config/redis.js";

export const EXTRACT_FACTS_QUEUE = "extract-facts";

export const extractFactsQueue = new Queue(EXTRACT_FACTS_QUEUE, {
  connection: queueRedis,
});
