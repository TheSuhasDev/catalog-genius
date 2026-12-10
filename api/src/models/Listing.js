import mongoose from "mongoose";

const listingSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
      index: true,
    },
    lang: {
      type: String,
      enum: ["en", "hi", "kn"],
      required: true,
    },
    title: { type: String, required: true },
    bullets: { type: [String], default: [] },
    description: { type: String, default: "" },
    attributes: { type: mongoose.Schema.Types.Mixed, default: {} },
    tags: { type: [String], default: [] },
    category: { type: String, default: "" },
    claims: { type: [mongoose.Schema.Types.Mixed], default: [] },
    status: {
      type: String,
      enum: ["ok", "failed", "fallback-model"],
      default: "ok",
    },
    modelUsed: { type: String, default: "" },
    generatedBy: {
      type: String,
      enum: ["llm", "fallback"],
      default: "llm",
    },
    promptVersion: { type: String, default: "v3" },
    qualityScore: { type: Number, default: null },
    qualityReasons: { type: [String], default: [] },
    errorDetail: { type: String, default: null },
    editHistory: { type: [mongoose.Schema.Types.Mixed], default: [] },
  },
  { timestamps: true }
);

listingSchema.index({ productId: 1, lang: 1 }, { unique: true });

export const Listing = mongoose.model("Listing", listingSchema);
