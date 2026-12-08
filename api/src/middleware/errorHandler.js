import multer from "multer";

export function notFoundHandler(req, res) {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.originalUrl}` });
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof multer.MulterError) {
    let message = err.message;
    if (err.code === "LIMIT_FILE_SIZE") {
      message = "Each image must be at most 8 MB";
    } else if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") {
      message = "Upload 0 to 3 images under the 'images' field";
    }
    return res.status(400).json({ error: message });
  }

  const statusCode = err.statusCode || err.status || 500;
  const message = err.message || "Internal server error";

  if (statusCode >= 500) {
    console.error("Unhandled API error:", message);
  }

  return res.status(statusCode).json({ error: message });
}
