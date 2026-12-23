/** Runs a real MongoDB for local work when none is installed. Data is kept in .data/mongo. */
import fs from "node:fs";
import path from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";
import { root } from "./config.ts";

if (process.env.MONGODB_URI?.trim()) {
  console.log("Using MONGODB_URI, so no local database is started.");
  setInterval(() => {}, 1 << 30);
} else {
  const dbPath = path.join(root, ".data", "mongo");
  fs.mkdirSync(dbPath, { recursive: true });
  console.log("Starting MongoDB. The first run downloads it, which can take a few minutes.");
  const db = await MongoMemoryServer.create({ instance: { port: 27018, dbPath, storageEngine: "wiredTiger", dbName: "pm_copilot" } });
  console.log("MongoDB is ready on port 27018.");
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void db.stop({ doCleanup: false }).then(() => process.exit(0)));
}
