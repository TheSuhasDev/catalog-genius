import { Router } from "express";
import { env } from "../config/env.js";
import { Job } from "../models/Job.js";

const router = Router();

router.get("/", async (_req, res, next) => {
  try {
    const jobs = await Job.find({ status: { $in: ["completed", "partial"] } })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    const count = jobs.length;
    let sumSeconds = 0;
    let sumLlmCalls = 0;
    let sumInputTokens = 0;
    let sumOutputTokens = 0;
    let sumImageGenCalls = 0;
    let sumGpuSeconds = 0;

    for (const j of jobs) {
      sumSeconds += Number(j.timings?.total || 0);
      sumLlmCalls += Number(j.usage?.llm_calls || 0);
      sumInputTokens += Number(j.usage?.input_tokens || 0);
      sumOutputTokens += Number(j.usage?.output_tokens || 0);
      sumImageGenCalls += Number(j.usage?.image_gen_calls || 0);
      sumGpuSeconds += Number(j.usage?.gpu_seconds || 0);
    }

    const avgSeconds = count > 0 ? sumSeconds / count : 0;
    const avgLlmCalls = count > 0 ? sumLlmCalls / count : 0;
    const avgInputTokens = count > 0 ? sumInputTokens / count : 0;
    const avgOutputTokens = count > 0 ? sumOutputTokens / count : 0;
    const avgImageGenCalls = count > 0 ? sumImageGenCalls / count : 0;
    const avgGpuSeconds = count > 0 ? sumGpuSeconds / count : 0;

    const pricesConfigured =
      env.COST_GPU_PER_HOUR_USD > 0 ||
      env.COST_LLM_INPUT_PER_1M_USD > 0 ||
      env.COST_LLM_OUTPUT_PER_1M_USD > 0 ||
      env.COST_IMAGE_GEN_PER_IMAGE_USD > 0 ||
      env.LISTING_PRICE_INR > 0;

    const gpuCostUsd = (avgGpuSeconds / 3600) * env.COST_GPU_PER_HOUR_USD;
    const llmCostUsd =
      (avgInputTokens / 1_000_000) * env.COST_LLM_INPUT_PER_1M_USD +
      (avgOutputTokens / 1_000_000) * env.COST_LLM_OUTPUT_PER_1M_USD;
    const imageCostUsd = avgImageGenCalls * env.COST_IMAGE_GEN_PER_IMAGE_USD;
    const avgCostUsd = gpuCostUsd + llmCostUsd + imageCostUsd;

    const avgCostInr = env.USD_INR > 0 ? avgCostUsd * env.USD_INR : null;
    const grossMarginInr =
      env.LISTING_PRICE_INR > 0 && avgCostInr !== null
        ? env.LISTING_PRICE_INR - avgCostInr
        : null;
    const grossMarginPct =
      env.LISTING_PRICE_INR > 0 && grossMarginInr !== null
        ? (grossMarginInr / env.LISTING_PRICE_INR) * 100
        : null;

    return res.json({
      total_jobs: count,
      averages: {
        total_seconds: Number(avgSeconds.toFixed(2)),
        llm_calls: Number(avgLlmCalls.toFixed(2)),
        input_tokens: Math.round(avgInputTokens),
        output_tokens: Math.round(avgOutputTokens),
        image_gen_calls: Number(avgImageGenCalls.toFixed(2)),
        gpu_seconds: Number(avgGpuSeconds.toFixed(2)),
      },
      pricing: {
        prices_configured: pricesConfigured,
        listing_price_inr: env.LISTING_PRICE_INR,
        usd_inr: env.USD_INR,
        avg_cost_usd: Number(avgCostUsd.toFixed(6)),
        avg_cost_inr: avgCostInr !== null ? Number(avgCostInr.toFixed(4)) : null,
        gross_margin_inr: grossMarginInr !== null ? Number(grossMarginInr.toFixed(4)) : null,
        gross_margin_pct: grossMarginPct !== null ? Number(grossMarginPct.toFixed(2)) : null,
      },
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
