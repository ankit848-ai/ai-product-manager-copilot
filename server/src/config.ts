import path from "node:path";
import { randomBytes } from "node:crypto";
import dotenv from "dotenv";

export const root = path.resolve(import.meta.dirname, "../..");
dotenv.config({ path: path.join(root, ".env"), quiet: true });

const secret = process.env.JWT_SECRET?.trim();
if (!secret) console.warn("JWT_SECRET is not set, so everyone is signed out when the server restarts. Set it in .env.");

export const config = {
  port: Number(process.env.PORT ?? 4000),
  mongoUrl: process.env.MONGODB_URI?.trim() || "mongodb://127.0.0.1:27018/pm_copilot",
  aiUrl: process.env.AI_SERVICE_URL ?? "http://127.0.0.1:8001",
  aiToken: process.env.AI_SERVICE_TOKEN ?? "local-dev-token",
  jwtSecret: secret || randomBytes(32).toString("hex"),
};
