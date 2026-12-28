import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { attachUser } from "./auth.js";
import { authRouter } from "./routes/auth.js";
import { legacyRouter, pageRouter } from "./routes/legacy.js";
import { errorHandler, notFoundHandler } from "./errors.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, "..", "public");

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "200kb" }));
  app.use(express.static(publicDir, { index: false, maxAge: 0 }));
  app.use(attachUser);
  app.use(authRouter);
  app.use(legacyRouter);
  app.use(pageRouter);
  app.get(["/", "/login", "/volunteer", "/coordinator"], (req, res) => {
    res.sendFile(path.join(publicDir, "index.html"));
  });
  app.use("/api", notFoundHandler);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
