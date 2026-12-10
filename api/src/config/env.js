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
  USD_INR: Number(process.env.USD_INR) || 0,
  LISTING_PRICE_INR: Number(process.env.LISTING_PRICE_INR) || 0,
};
