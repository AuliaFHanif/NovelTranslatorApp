require("dotenv").config();
console.log("[dotenv] ✓ Environment variables injected");

const express = require("express");
const cors = require("cors");
const { sequelize } = require("./models");
const chapterRoutes = require("./routes/chapters");
const seriesRoutes = require("./routes/series");
const proxyRoutes = require("./routes/proxy");
const translationRoutes = require("./routes/translation");
const settingsRoutes = require("./routes/settings");
const sceneRoutes = require("./routes/scenes");
const glossaryRoutes = require("./routes/glossary");

const app = express();
const PORT = process.env.PORT || 5000;
// Bind to loopback by default — the API has no auth and exposes an LLM proxy.
// Set HOST=0.0.0.0 explicitly to expose on the LAN.
const HOST = process.env.HOST || "127.0.0.1";
// Scoped CORS: only the Vite dev server origin by default; override with
// CORS_ORIGIN (comma-separated) if the frontend is served elsewhere.
const CORS_ORIGINS = (process.env.CORS_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

// Middleware
app.use(cors({ origin: CORS_ORIGINS }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logging
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// Routes
app.use("/api/series", seriesRoutes);
app.use("/api/chapters", chapterRoutes);
app.use("/api/llm", proxyRoutes);
app.use("/api/health", proxyRoutes);
app.use("/api/translation", translationRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/scenes", sceneRoutes);
app.use("/api/glossary-terms", glossaryRoutes);

// Health check endpoint
app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok", timestamp: new Date().toISOString() });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: "Route not found", path: req.path });
});

// Error handler
app.use((err, req, res, next) => {
  console.error("Error:", err);
  res.status(500).json({ error: err.message || "Internal server error" });
});

// Database sync and server start
sequelize
  .authenticate()
  .then(() => {
    console.log("✓ Database connection successful");
    const server = app.listen(PORT, HOST, () => {
      console.log(`✓ Server running on http://${HOST}:${PORT}`);
      console.log(`✓ API endpoints:`);
      console.log(`  - GET  /api/series         (list all series)`);
      console.log(`  - POST /api/series         (create series)`);
      console.log(`  - GET  /api/chapters       (list chapters)`);
      console.log(`  - POST /api/chapters       (create chapter)`);
      console.log(`  - GET  /api/chapters/:id   (get chapter)`);
      console.log(`  - POST /api/llm            (LM Studio proxy)`);
      console.log(`  - GET  /api/health         (service health)`);
      console.log(`  - GET  /api/scenes/chapters/:chapterId`);
      console.log(`  - POST /api/scenes/:id/translate`);
      console.log(`  - POST /api/scenes/:id/polish`);
    });

    // AI-backed routes can legitimately run for minutes: with the model's reasoning
    // phase enabled, tone/narrative analysis measures ~2.5 min for a mid-size scene
    // and longer for big ones. Node's default requestTimeout (5 min) destroys the
    // connection mid-request, which the UI can only report as a generic failure, so
    // align the HTTP timeouts with the LLM client budget (LLM_TIMEOUT, 15 min default).
    const requestTimeoutMs = parseInt(process.env.LLM_TIMEOUT, 10) || 900000;
    server.requestTimeout = requestTimeoutMs;
    server.headersTimeout = requestTimeoutMs;
    server.keepAliveTimeout = 65000;
  })
  .catch((err) => {
    console.error("✗ Database connection failed:", err.message);
    process.exit(1);
  });

module.exports = app;
