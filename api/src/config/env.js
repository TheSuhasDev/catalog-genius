import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, "../../.env");

dotenv.config({ path: envPath });

export const env = {
  PORT: Number(process.env.PORT) || 5000,
  MONGO_URI: process.env.MONGO_URI || "",
  REDIS_URL: process.env.REDIS_URL || "",
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || "",
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY || "",
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET || "",
  AI_SERVICE_URL: (process.env.AI_SERVICE_URL || "http://localhost:8000").replace(/\/+$/, ""),
  COST_GPU_PER_HOUR_USD: Number(process.env.COST_GPU_PER_HOUR_USD) || 0,
  COST_LLM_INPUT_PER_1M_USD: Number(process.env.COST_LLM_INPUT_PER_1M_USD) || 0,
  COST_LLM_OUTPUT_PER_1M_USD: Number(process.env.COST_LLM_OUTPUT_PER_1M_USD) || 0,
  COST_IMAGE_GEN_PER_IMAGE_USD: Number(process.env.COST_IMAGE_GEN_PER_IMAGE_USD) || 0,
  USD_INR: Number(process.env.USD_INR) || 85,
  LISTING_PRICE_INR: Number(process.env.LISTING_PRICE_INR) || 39,
  SHADOW_LLM_INPUT_INR_PER_1M: Number(process.env.SHADOW_LLM_INPUT_INR_PER_1M) || 8.5,
  SHADOW_LLM_OUTPUT_INR_PER_1M: Number(process.env.SHADOW_LLM_OUTPUT_INR_PER_1M) || 34,
  SHADOW_GPU_INR_PER_HOUR: Number(process.env.SHADOW_GPU_INR_PER_HOUR) || 35,
  SHADOW_IMAGE_GEN_INR_PER_IMAGE: Number(process.env.SHADOW_IMAGE_GEN_INR_PER_IMAGE) || 0.25,
  PUBLIC_BASE_URL: (process.env.PUBLIC_BASE_URL || "http://localhost:5173").replace(/\/+$/, ""),
  TRUSTCARD_SECRET: process.env.TRUSTCARD_SECRET || "catalog-genius-dev-trustcard-secret",
  AUTH_SECRET: process.env.AUTH_SECRET || "catalog-genius-dev-auth-secret",
  QUOTA_LISTINGS_PER_MONTH: Number(process.env.QUOTA_LISTINGS_PER_MONTH) || 5,
  QUOTA_CHECKS_PER_MONTH: Number(process.env.QUOTA_CHECKS_PER_MONTH) || 10,
  FORCE_DRIFT_TEST: String(process.env.FORCE_DRIFT_TEST || "0") === "1",
};
