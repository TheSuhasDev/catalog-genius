import express from "express";
import cors from "cors";
import healthRoutes from "./routes/health.js";
import productRoutes from "./routes/products.js";
import jobRoutes from "./routes/jobs.js";
import authenticateRoutes from "./routes/authenticate.js";
import verifyRoutes from "./routes/verify.js";
import usageRoutes from "./routes/usage.js";
import listingRoutes from "./routes/listings.js";
import authRoutes from "./routes/auth.js";
import transcribeRoutes from "./routes/transcribe.js";
import { attachOptionalUser } from "./middleware/auth.js";
import { notFoundHandler, errorHandler } from "./middleware/errorHandler.js";

const app = express();

app.use(
  cors({
    origin: "http://localhost:5173",
    credentials: true,
  })
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(attachOptionalUser);

app.use("/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/products", productRoutes);
app.use("/api/jobs", jobRoutes);
app.use("/api/authenticate", authenticateRoutes);
app.use("/api/verify", verifyRoutes);
app.use("/api/usage", usageRoutes);
app.use("/api/listings", listingRoutes);
app.use("/api/transcribe", transcribeRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
