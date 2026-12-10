import crypto from "node:crypto";
import mongoose from "mongoose";

export function generatePublicId() {
  return crypto.randomBytes(9).toString("base64url").slice(0, 12);
}

const trustCardSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
      index: true,
    },
    imageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Image",
      required: true,
      index: true,
    },
    imageUrl: { type: String, default: "" },
    label: {
      type: String,
      enum: ["original", "enhanced", "ai-generated"],
      required: true,
    },
    fidelity: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    alignment: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    authenticity: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    flagged: { type: Boolean, default: false },
    reason_codes: { type: [String], default: [] },
    imageHash: { type: String, default: "" },
    signedAt: { type: String, default: "" },
    signature: { type: String, default: "" },
    publicId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      default: generatePublicId,
    },
  },
  { timestamps: true }
);

export const TrustCard = mongoose.model("TrustCard", trustCardSchema);
