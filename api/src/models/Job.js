import mongoose from "mongoose";

const jobSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    type: { type: String, default: "extract-facts" },
    stage: { type: String, default: "queued" },
    progress: { type: Number, min: 0, max: 100, default: 0 },
    error: { type: String, default: null },
  },
  { timestamps: true }
);

export const Job = mongoose.model("Job", jobSchema);
