import mongoose from "mongoose";

const trustCardReportSchema = new mongoose.Schema(
  {
    publicId: { type: String, required: true, index: true },
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      default: null,
    },
    reason: { type: String, required: true, trim: true },
    details: { type: String, default: "", trim: true },
    reporterEmail: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["submitted", "reviewed"],
      default: "submitted",
    },
  },
  { timestamps: true }
);

export const TrustCardReport = mongoose.model("TrustCardReport", trustCardReportSchema);
