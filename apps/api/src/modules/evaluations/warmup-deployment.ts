import { lookup } from "dns/promises";
import { request } from "https";

export class WarmupEvidenceError extends Error {}

/** Only globally routed IPv4 addresses; pin the checked address to defeat DNS rebinding. */
export function isPublicDeploymentAddress(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some(p => !Number.isInteger(p) || p < 0 || p > 255)) return false;
  const [a, b, c] = parts;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0 || b === 2)) ||
    (a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) || (a === 203 && b === 0 && c === 113));
}
export function deploymentUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new WarmupEvidenceError("Use a valid public HTTPS deployment URL"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443") throw new WarmupEvidenceError("Use a public HTTPS deployment on port 443");
  return url;
}
export const DEPLOYMENT_STARTUP_WAIT_MS = 120000;
const RETRY_DELAY_MS = 5000;
type DeploymentResponse = { url: string; status: number; type: string; body: string };

/** Do not mistake the hosting provider's startup interstitial for the team's app. */
export function isHostingStartupPage(url: string, html: string): boolean {
  const branded = new URL(url).hostname.endsWith(".onrender.com") || /render\.com|render-static|powered by render/i.test(html);
  return branded && (/<title[^>]*>[^<]*(?:application loading|service (?:is )?(?:starting|waking)|render[^<]*(?:loading|starting))[^<]*<\/title>/i.test(html) ||
    /(?:your|this) (?:service|application) is (?:starting|waking|spinning) up|service is currently starting|onrender\.com.*spinning up/i.test(html));
}

async function inspectOnce(value: string, redirects: number, deadline: number): Promise<DeploymentResponse> {
  if (redirects > 3) throw new WarmupEvidenceError("Too many deployment redirects");
  const url = deploymentUrl(value);
  let dnsTimer: ReturnType<typeof setTimeout> | undefined;
  const addresses = await Promise.race([
    lookup(url.hostname, { all: true, family: 4 }),
    new Promise<never>((_resolve, reject) => { dnsTimer = setTimeout(() => reject(new Error("Deployment DNS lookup timed out")), Math.max(1, Math.min(5000, deadline - Date.now()))); }),
  ]).finally(() => clearTimeout(dnsTimer));
  if (!addresses.length || addresses.some(a => !isPublicDeploymentAddress(a.address))) throw new WarmupEvidenceError("The deployment must resolve to public internet addresses");
  const response = await new Promise<{ status: number; location?: string; type: string; body: string }>((resolve, reject) => {
    const req = request(url, { method: "GET", family: 4, lookup: (_host, _options, callback) => callback(null, addresses[0].address, 4), headers: { Accept: "text/html", "Accept-Encoding": "identity", "User-Agent": "ACMP-Warmup-Evaluator/1.0" } }, res => {
      const chunks: Buffer[] = []; let size = 0;
      res.on("data", (chunk: Buffer) => { size += chunk.length; if (size > 512 * 1024) { req.destroy(new WarmupEvidenceError("Deployment response exceeds 512 KB")); return; } chunks.push(chunk); });
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode || 0, location: res.headers.location, type: res.headers["content-type"] || "", body: Buffer.concat(chunks).toString("utf8") }));
    });
    const timer = setTimeout(() => req.destroy(new Error("Deployment did not respond within 15 seconds")), Math.max(1, Math.min(15000, deadline - Date.now())));
    req.on("close", () => clearTimeout(timer)); req.on("error", reject); req.end();
  });
  if ([301, 302, 303, 307, 308].includes(response.status) && response.location) return inspectOnce(new URL(response.location, url).toString(), redirects + 1, deadline);
  return { url: url.toString(), ...response };
}

export async function inspectWarmupDeployment(value: string, options: { maxWaitMs?: number; onWait?: (message: string) => Promise<void> } = {}): Promise<{ url: string; html: string }> {
  deploymentUrl(value);
  const wait = Math.min(DEPLOYMENT_STARTUP_WAIT_MS, Math.max(0, options.maxWaitMs ?? DEPLOYMENT_STARTUP_WAIT_MS));
  const deadline = Date.now() + wait;
  let lastObservation = "The hosting service did not become ready";
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      const response = await inspectOnce(value, 0, deadline);
      const starting = isHostingStartupPage(response.url, response.body);
      if (!starting && response.status === 200 && /^text\/html\b/i.test(response.type) && /<(?:html|body|div|main)\b/i.test(response.body)) return { url: response.url, html: response.body.slice(0, 30000) };
      const temporary = [408, 425, 429].includes(response.status) || response.status >= 500;
      if (!starting && !temporary) throw new WarmupEvidenceError(`The deployment must serve a publicly accessible HTML web app (HTTP 200); received HTTP ${response.status}${response.status === 200 ? " without an HTML application" : ""}. Check the deployment URL before retrying.`);
      lastObservation = starting ? "The hosting provider is still showing its application startup page" : `Warmup deployment temporarily unavailable (HTTP ${response.status})`;
    } catch (error) {
      if (error instanceof WarmupEvidenceError) throw error;
      const message = error instanceof Error ? error.message : "Unknown deployment connection error";
      if (!/timed? ?out|did not respond|econnreset|econnrefused|etimedout|eai_again|socket hang up/i.test(message)) throw error;
      lastObservation = message;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0 || attempt === 24) break;
    await options.onWait?.(`${lastObservation}. Waiting for the app to wake up; ${Math.ceil(remaining / 1000)} seconds remain in this check.`);
    await new Promise(resolve => setTimeout(resolve, Math.min(RETRY_DELAY_MS, remaining)));
    if (Date.now() >= deadline) break;
  }
  throw new Error(`Warmup deployment did not become ready within ${Math.ceil(wait / 1000)} seconds. ${lastObservation}. Open the URL, allow the host to start, then retry evaluation.`);
}
