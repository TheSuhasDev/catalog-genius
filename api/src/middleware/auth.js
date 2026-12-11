import crypto from "node:crypto";
import { env } from "../config/env.js";
import { currentMonthKey, User } from "../models/User.js";

let _ephemeralAuthSecret = null;

function getAuthSecret() {
  if (env.AUTH_SECRET && String(env.AUTH_SECRET).trim()) {
    return String(env.AUTH_SECRET).trim();
  }
  if (!_ephemeralAuthSecret) {
    _ephemeralAuthSecret = crypto.randomBytes(32).toString("hex");
    console.warn("AUTH_SECRET env var not set; using ephemeral runtime auth key.");
  }
  return _ephemeralAuthSecret;
}

function signTokenPayload(payloadB64) {
  return crypto.createHmac("sha256", getAuthSecret()).update(payloadB64).digest("base64url");
}

export function issueAuthToken(user) {
  const payload = {
    uid: String(user._id),
    email: user.email,
    iat: Date.now(),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signTokenPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function verifyAuthToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expectedSig = signTokenPayload(payloadB64);
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    return JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

export function serializeUserQuota(user) {
  return {
    id: String(user._id),
    email: user.email,
    plan: user.plan || "free",
    monthKey: user.monthKey,
    listingsUsed: user.listingsUsed || 0,
    listingsLimit: env.QUOTA_LISTINGS_PER_MONTH,
    listingsRemaining: Math.max(0, env.QUOTA_LISTINGS_PER_MONTH - (user.listingsUsed || 0)),
    checksUsed: user.checksUsed || 0,
    checksLimit: env.QUOTA_CHECKS_PER_MONTH,
    checksRemaining: Math.max(0, env.QUOTA_CHECKS_PER_MONTH - (user.checksUsed || 0)),
  };
}

export async function attachOptionalUser(req, _res, next) {
  try {
    const authHeader = String(req.headers.authorization || "");
    const rawToken =
      authHeader.toLowerCase().startsWith("bearer ")
        ? authHeader.slice(7).trim()
        : String(req.headers["x-auth-token"] || "").trim();

    if (!rawToken) {
      req.user = null;
      return next();
    }

    const decoded = verifyAuthToken(rawToken);
    if (!decoded?.uid) {
      req.user = null;
      return next();
    }

    const user = await User.findById(decoded.uid);
    if (!user) {
      req.user = null;
      return next();
    }

    const mk = currentMonthKey();
    if (user.monthKey !== mk) {
      user.monthKey = mk;
      user.listingsUsed = 0;
      user.checksUsed = 0;
      await user.save();
    }
    req.user = user;
    return next();
  } catch {
    req.user = null;
    return next();
  }
}

export function checkQuota(user, kind) {
  if (!user) return { allowed: true };
  if (kind === "listings") {
    const limit = env.QUOTA_LISTINGS_PER_MONTH;
    if ((user.listingsUsed || 0) >= limit) {
      return {
        allowed: false,
        message: `Monthly free quota reached (${limit} listings per month). Upgrade or delete old demo data.`,
      };
    }
  } else if (kind === "checks") {
    const limit = env.QUOTA_CHECKS_PER_MONTH;
    if ((user.checksUsed || 0) >= limit) {
      return {
        allowed: false,
        message: `Monthly free quota reached (${limit} image checks per month).`,
      };
    }
  }
  return { allowed: true };
}

export async function recordQuotaUsage(user, kind) {
  if (!user) return;
  if (kind === "listings") {
    user.listingsUsed = (user.listingsUsed || 0) + 1;
  } else if (kind === "checks") {
    user.checksUsed = (user.checksUsed || 0) + 1;
  }
  await user.save();
}
