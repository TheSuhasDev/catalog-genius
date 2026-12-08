import { Worker } from "bullmq";
import { env } from "../config/env.js";
import { createRedisConnection } from "../config/redis.js";
import { Product } from "../models/Product.js";
import { Job } from "../models/Job.js";
import { EXTRACT_FACTS_QUEUE } from "../queues/extractFactsQueue.js";

const VALID_SOURCES = new Set(["seller_text", "ocr", "vision"]);
const VALID_STATUSES = new Set(["ok", "conflicted", "missing"]);

function normalizeFacts(rawFacts) {
  if (!Array.isArray(rawFacts)) return [];
  return rawFacts
    .filter((item) => item && typeof item.key === "string" && item.key.trim())
    .map((item) => ({
      key: item.key.trim(),
      value: item.value ?? null,
      source: VALID_SOURCES.has(item.source) ? item.source : "vision",
      status: VALID_STATUSES.has(item.status) ? item.status : "ok",
      alternatives: Array.isArray(item.alternatives) ? item.alternatives : [],
    }));
}

async function updateJobState(jobId, bullJob, stage, progress, error = null) {
  await Job.findByIdAndUpdate(jobId, { stage, progress, error });
  if (bullJob) {
    await bullJob.updateProgress(progress);
  }
}

async function processExtractFacts(bullJob) {
  const { productId, jobId, imageUrls = [], description = "", category = "" } = bullJob.data;

  try {
    await Product.findByIdAndUpdate(productId, { status: "processing" });
    await updateJobState(jobId, bullJob, "extracting_facts", 10);

    const response = await fetch(`${env.AI_SERVICE_URL}/ai/extract-facts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "true",
      },
      body: JSON.stringify({ imageUrls, description, category }),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(
        `AI service responded with status ${response.status}${text ? `: ${text.slice(0, 300)}` : ""}`
      );
    }

    await updateJobState(jobId, bullJob, "saving_facts", 70);

    const data = await response.json();
    const facts = normalizeFacts(data.facts);

    await Product.findByIdAndUpdate(productId, {
      facts,
      status: "completed",
    });

    await updateJobState(jobId, bullJob, "completed", 100);
    return { factCount: facts.length };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await Product.findByIdAndUpdate(productId, { status: "failed" }).catch(() => {});
    await Job.findByIdAndUpdate(jobId, {
      stage: "failed",
      error: message,
    }).catch(() => {});
    throw err;
  }
}

/**
 * Start the BullMQ worker for the "extract-facts" queue.
 */
export function startExtractFactsWorker() {
  const workerConnection = createRedisConnection();
  const worker = new Worker(EXTRACT_FACTS_QUEUE, processExtractFacts, {
    connection: workerConnection,
  });

  worker.on("completed", (job) => {
    console.log(`Job ${job.id} (${job.name}) completed`);
  });

  worker.on("failed", (job, err) => {
    console.error(`Job ${job?.id} (${job?.name}) failed:`, err.message);
  });

  worker.on("error", (err) => {
    console.error("Extract-facts worker error:", err.message);
  });

  const originalClose = worker.close.bind(worker);
  worker.close = async (...args) => {
    await originalClose(...args);
    if (workerConnection.status !== "end") {
      await workerConnection.quit().catch(() => {});
    }
  };

  return worker;
}
