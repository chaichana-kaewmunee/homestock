import { describe, expect, it } from "vitest";
import vercelConfig from "../../vercel.json";

interface VercelHeaderEntry {
  key: string;
  value: string;
}

interface VercelConfig {
  headers?: Array<{
    source: string;
    headers: VercelHeaderEntry[];
  }>;
}

function headerMapFor(config: VercelConfig, source: string): Record<string, string> {
  const rule = config.headers?.find((entry) => entry.source === source);
  const map: Record<string, string> = {};
  for (const h of rule?.headers ?? []) {
    map[h.key] = h.value;
  }
  return map;
}

describe("Vercel HTTP Security Headers Configuration", () => {
  const config = vercelConfig as VercelConfig;
  const globalHeaders = headerMapFor(config, "/(.*)");
  const cspHeaders = headerMapFor(config, "/((?!api/|health$|ready$).*)");
  const swHeaders = headerMapFor(config, "/sw.js");

  it("sets core browser hardening headers globally without overriding platform HSTS", () => {
    expect(globalHeaders["X-Content-Type-Options"]).toBe("nosniff");
    expect(globalHeaders["X-Frame-Options"]).toBe("DENY");
    expect(globalHeaders["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(globalHeaders["Permissions-Policy"]).toBe(
      "camera=(self), microphone=(), geolocation=()"
    );
    expect(globalHeaders["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(globalHeaders["Cross-Origin-Resource-Policy"]).toBe("same-site");
    expect(globalHeaders["Cross-Origin-Embedder-Policy"]).toBe("credentialless");
    expect(globalHeaders["X-Permitted-Cross-Domain-Policies"]).toBe("none");
    // Platform edge (Vercel) manages HSTS for *.vercel.app; avoid conflicting duplicate values.
    expect(globalHeaders["Strict-Transport-Security"]).toBeUndefined();
    expect(cspHeaders["Strict-Transport-Security"]).toBeUndefined();
  });

  it("sets a strict, SPA-compatible Content-Security-Policy scoped away from proxied API routes", () => {
    const csp = cspHeaders["Content-Security-Policy"];
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/);
    expect(csp).toContain("connect-src 'self' wss://homestockapi-production.up.railway.app");
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("manifest-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
  });

  it("prevents stale caching of the PWA service worker", () => {
    expect(swHeaders["Cache-Control"]).toBe("no-cache, no-store, must-revalidate");
  });
});
