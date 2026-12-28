/** Runs a real MongoDB and PostgreSQL for local work when none is configured. Data is kept in .data. */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { MongoMemoryServer } from "mongodb-memory-server";
import { root } from "./config.ts";

/** On Windows a database can outlive a closed terminal. If ours is still running, it is used again. */
const listening = (port: number) => new Promise<boolean>((done) => { const s = net.connect(port, "127.0.0.1", () => { s.destroy(); done(true); }); s.on("error", () => done(false)); });

const stops: (() => Promise<unknown>)[] = [];
let leaving = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => { if (leaving) return; leaving = true; void Promise.allSettled(stops.map((s) => s())).then(() => process.exit(0)); });
setInterval(() => {}, 1 << 30);

if (process.env.MONGODB_URI?.trim()) console.log("Using MONGODB_URI, so no local MongoDB is started.");
else {
  const dbPath = path.join(root, ".data", "mongo");
  fs.mkdirSync(dbPath, { recursive: true });
  console.log("Starting MongoDB. The first run downloads it, which can take a few minutes.");
  const db = await MongoMemoryServer.create({ instance: { port: 27018, dbPath, storageEngine: "wiredTiger", dbName: "pm_copilot" } });
  stops.push(() => db.stop({ doCleanup: false }));
  console.log("MongoDB is ready on port 27018.");
}

if (process.env.POSTGRES_URL?.trim()) console.log("Using POSTGRES_URL, so no local PostgreSQL is started.");
else if (await listening(5433)) console.log("PostgreSQL is already running on port 5433.");
else {
  // Only this computer can connect, so the password is a fixed local one.
  const databaseDir = path.join(root, ".data", "postgres"), isNew = !fs.existsSync(path.join(databaseDir, "PG_VERSION"));
  const said: string[] = [], note = (m: unknown) => { said.push(String(m)); if (said.length > 20) said.shift(); };
  const pg = new EmbeddedPostgres({ databaseDir, port: 5433, user: "prism", password: "prism-local", authMethod: "scram-sha-256", persistent: true, initdbFlags: ["--encoding=UTF8", "--locale=C"], postgresFlags: ["-c", "listen_addresses=127.0.0.1"], createPostgresUser: process.platform === "linux" && process.getuid?.() === 0, onLog: note, onError: note });
  try {
    if (isNew) await pg.initialise();
    await pg.start();
    stops.push(() => pg.stop());
    if (isNew) await pg.createDatabase("prism");
    console.log("PostgreSQL is ready on port 5433.");
  } catch (err) { console.warn("PostgreSQL did not start, so the report view is off. Everything else works.", err ?? "", said.join("\n")); }
}
