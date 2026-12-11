import mongoose from "mongoose";

const imageSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: ["input", "packshot", "packshot_variant", "generated"],
      required: true,
    },
    url: { type: String, required: true },
    label: {
      type: String,
      enum: ["original", "enhanced", "ai-generated"],
      required: true,
    },
    pixel_test: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    alignment: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    fidelity: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    authenticity: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    flagged: { type: Boolean, default: false },
    reason_codes: { type: [String], default: [] },
    background_source: { type: String, enum: ["generated", "stored_fallback", ""], default: "generated" },
    style: { type: String, default: "studio_white" },
    round: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const Image = mongoose.model("Image", imageSchema);
