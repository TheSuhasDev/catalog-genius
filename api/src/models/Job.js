import mongoose from "mongoose";

const jobSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    type: { type: String, default: "extract-facts" },
    status: {
      type: String,
      enum: ["queued", "processing", "completed", "partial", "failed"],
      default: "queued",
    },
    stage: { type: String, default: "queued" },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    steps: { type: [mongoose.Schema.Types.Mixed], default: [] },
    readyBranches: {
      type: mongoose.Schema.Types.Mixed,
      default: { facts: false, image: false, listing: false },
    },
    timings: { type: mongoose.Schema.Types.Mixed, default: {} },
    usage: { type: mongoose.Schema.Types.Mixed, default: {} },
    failed_languages: { type: [String], default: [] },
    warnings: { type: [String], default: [] },
    error: { type: String, default: null },
  },
  { timestamps: true }
);

export const Job = mongoose.model("Job", jobSchema);
