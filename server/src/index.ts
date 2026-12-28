import mongoose from "mongoose";
import { app } from "./app.ts";
import { config } from "./config.ts";
import { resume } from "./jobs.ts";

for (let n = 1; ; n++) {
  try { await mongoose.connect(config.mongoUrl, { serverSelectionTimeoutMS: 4000 }); break; }
  catch (err) {
    if (n === 1) console.log("Waiting for MongoDB…");
    if (n >= 90) { console.error("MongoDB can't be reached. Check MONGODB_URI in .env, or start it with npm run dev.", (err as Error).message); process.exit(1); }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
await resume();
app.listen(config.port, process.env.HOST || "127.0.0.1", () => console.log(`API ready on http://localhost:${config.port}`));
