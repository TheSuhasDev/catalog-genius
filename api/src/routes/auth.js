import { Router } from "express";
import { issueAuthToken, serializeUserQuota } from "../middleware/auth.js";
import { Image } from "../models/Image.js";
import { Job } from "../models/Job.js";
import { Listing } from "../models/Listing.js";
import { Product } from "../models/Product.js";
import { TrustCard } from "../models/TrustCard.js";
import { TrustCardReport } from "../models/TrustCardReport.js";
import { currentMonthKey, User } from "../models/User.js";

const router = Router();

router.post("/login", async (req, res, next) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: "Enter a valid email address" });
    }

    const mk = currentMonthKey();
    let user = await User.findOne({ email });
    if (!user) {
      user = await User.create({
        email,
        monthKey: mk,
        listingsUsed: 0,
        checksUsed: 0,
        plan: "free",
        privacyConsentAt: new Date(),
        lastLoginAt: new Date(),
      });
    } else {
      if (user.monthKey !== mk) {
        user.monthKey = mk;
        user.listingsUsed = 0;
        user.checksUsed = 0;
      }
      user.lastLoginAt = new Date();
      await user.save();
    }

    const token = issueAuthToken(user);
    return res.json({
      token,
      user: serializeUserQuota(user),
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/me", async (req, res) => {
  if (!req.user) {
    return res.json({ user: null });
  }
  return res.json({ user: serializeUserQuota(req.user) });
});

router.delete("/me", async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: "Sign in first to delete your account data" });
    }

    const email = req.user.email;
    const uid = String(req.user._id);
    const products = await Product.find({
      userId: { $in: [email, uid] },
    })
      .select("_id")
      .lean();
    const productIds = products.map((p) => p._id);

    const cardDocs = productIds.length
      ? await TrustCard.find({ productId: { $in: productIds } }).select("publicId").lean()
      : [];
    const publicIds = cardDocs.map((c) => c.publicId);

    const [delJobs, delImages, delListings, delCards, delReports, delProducts] = await Promise.all([
      productIds.length ? Job.deleteMany({ productId: { $in: productIds } }) : { deletedCount: 0 },
      productIds.length ? Image.deleteMany({ productId: { $in: productIds } }) : { deletedCount: 0 },
      productIds.length ? Listing.deleteMany({ productId: { $in: productIds } }) : { deletedCount: 0 },
      productIds.length ? TrustCard.deleteMany({ productId: { $in: productIds } }) : { deletedCount: 0 },
      publicIds.length ? TrustCardReport.deleteMany({ publicId: { $in: publicIds } }) : { deletedCount: 0 },
      Product.deleteMany({ userId: { $in: [email, uid] } }),
    ]);

    await User.deleteOne({ _id: req.user._id });

    return res.json({
      deleted: true,
      email,
      deletedCounts: {
        products: delProducts.deletedCount || 0,
        jobs: delJobs.deletedCount || 0,
        images: delImages.deletedCount || 0,
        listings: delListings.deletedCount || 0,
        trustCards: delCards.deletedCount || 0,
        reports: delReports.deletedCount || 0,
      },
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
