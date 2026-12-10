import mongoose from "mongoose";

export function currentMonthKey() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    monthKey: { type: String, default: currentMonthKey },
    listingsUsed: { type: Number, default: 0 },
    checksUsed: { type: Number, default: 0 },
    plan: { type: String, enum: ["free"], default: "free" },
    privacyConsentAt: { type: Date, default: Date.now },
    lastLoginAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const User = mongoose.model("User", userSchema);
