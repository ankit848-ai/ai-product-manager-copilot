/** Runs a real MongoDB and PostgreSQL for local work when none is configured. Data is kept in .data. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import { MongoMemoryServer } from "mongodb-memory-server";
import { root } from "./config.ts";

const listening = (port: number) => new Promise<boolean>((done) => { const s = net.connect(port, "127.0.0.1", () => { s.destroy(); done(true); }); s.on("error", () => done(false)); });
/** Closing a terminal on Windows can kill PostgreSQL but leave its helpers holding the port. Only this project's own are stopped. */
function clearLeftovers() {
  if (process.platform !== "win32") return;
  const own = path.join(root, "server", "node_modules", path.sep).replaceAll("'", "''");
  spawnSync("powershell", ["-NoProfile", "-Command", `Get-CimInstance Win32_Process -Filter "Name='postgres.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Replace('/', '\\').Trim('"').StartsWith('${own}', 'OrdinalIgnoreCase') } | ForEach-Object { taskkill /PID $_.ProcessId /F }`], { stdio: "ignore", timeout: 20_000 });
}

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
else {
  // Only this computer can connect, so the password is a fixed local one.
  const databaseDir = path.join(root, ".data", "postgres"), isNew = !fs.existsSync(path.join(databaseDir, "PG_VERSION"));
  let reuse = false;
  const said: string[] = [], note = (m: unknown) => { said.push(String(m)); if (said.length > 20) said.shift(); };
  const pg = new EmbeddedPostgres({ databaseDir, port: 5433, user: "prism", password: "prism-local", authMethod: "scram-sha-256", persistent: true, initdbFlags: ["--encoding=UTF8", "--locale=C"], postgresFlags: ["-c", "listen_addresses=127.0.0.1"], createPostgresUser: process.platform === "linux" && process.getuid?.() === 0, onLog: note, onError: note });
  const works = async () => { const c = pg.getPgClient("prism"); c.on("error", () => {}); try { await Promise.race([c.connect(), new Promise((_, no) => setTimeout(no, 5000))]); return true; } catch { return false; } finally { void c.end().catch(() => {}); } };
  if (await listening(5433)) {
    if (await works()) reuse = true;
    else { clearLeftovers(); await new Promise((r) => setTimeout(r, 1500)); }
  }
  if (reuse) console.log("PostgreSQL is already running on port 5433.");
  else try {
    if (isNew) await pg.initialise();
    await pg.start();
    stops.push(() => pg.stop());
    if (isNew) await pg.createDatabase("prism");
    console.log("PostgreSQL is ready on port 5433.");
  } catch (err) { console.warn("PostgreSQL did not start, so the report view is off. Everything else works.", err ?? "", said.join("\n")); }
}
