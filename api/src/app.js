import express from "express";
import cors from "cors";
import healthRoutes from "./routes/health.js";
import productRoutes from "./routes/products.js";
import jobRoutes from "./routes/jobs.js";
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

app.use("/health", healthRoutes);
app.use("/api/products", productRoutes);
app.use("/api/jobs", jobRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
