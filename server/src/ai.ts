import { config } from "./config.ts";
import { HttpError } from "./http.ts";

/** Calls the Python service. It retries when the service is unreachable and reports the failure plainly. */
export async function ai<T>(path: string, body?: unknown): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(config.aiUrl + path, {
        method: body ? "POST" : "GET", headers: { "content-type": "application/json", "x-service-token": config.aiToken },
        body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(240_000),
      });
    } catch (err) {
      if ((err as Error).name !== "TimeoutError" && attempt < 2) { await new Promise((r) => setTimeout(r, 800 * (attempt + 1))); continue; }
      throw new HttpError(503, "The AI service isn't responding. Check that it is running on " + config.aiUrl + ".");
    }
    if (res.ok) return (await res.json()) as T;
    console.error("AI service", path, res.status, (await res.text()).slice(0, 500));
    throw new HttpError(502, `The AI service returned an error (${res.status}).`);
  }
}
