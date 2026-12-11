import mongoose from "mongoose";

const factSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true },
    value: { type: mongoose.Schema.Types.Mixed, default: null },
    source: {
      type: String,
      enum: ["seller_text", "seller", "ocr", "vision"],
      required: true,
    },
    confidence: { type: Number, default: 0.9 },
    status: {
      type: String,
      enum: ["ok", "conflicted", "missing"],
      required: true,
    },
    alternatives: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
  },
  { _id: false }
);

const productSchema = new mongoose.Schema(
  {
    userId: { type: String, default: "anonymous", trim: true },
    category: { type: String, default: "", trim: true },
    inputImages: { type: [String], default: [] },
    description: { type: String, default: "" },
    facts: { type: [factSchema], default: [] },
    omitted_facts: { type: [String], default: [] },
    failed_languages: { type: [String], default: [] },
    translation_status: {
      hi: { type: String, enum: ["pending", "ok", "failed", ""], default: "" },
      kn: { type: String, enum: ["pending", "ok", "failed", ""], default: "" },
    },
    warnings: { type: [String], default: [] },
    listingOutOfDate: { type: Boolean, default: false },
    insufficientFacts: { type: Boolean, default: false },
    missingDetailSuggestions: { type: [mongoose.Schema.Types.Mixed], default: [] },
    refinementCount: { type: Number, default: 0 },
    maxRefinements: { type: Number, default: 3 },
    refinementHistory: { type: [mongoose.Schema.Types.Mixed], default: [] },
    imageApproved: { type: Boolean, default: false },
    listingApproved: { type: Boolean, default: false },
    approved: { type: Boolean, default: false },
    genericComparison: { type: mongoose.Schema.Types.Mixed, default: null },
    batchId: { type: String, default: "", index: true },
    status: {
      type: String,
      enum: ["pending", "processing", "completed", "partial", "failed"],
      default: "pending",
    },
  },
  { timestamps: true }
);

export const Product = mongoose.model("Product", productSchema);
