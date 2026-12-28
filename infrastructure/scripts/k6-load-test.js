import http from "k6/http";
import { check, sleep } from "k6";

// HomeStock — Gate C k6 Load Test Script
// Usage:
//   k6 run -e BASE_URL=https://staging.homestock.example.com \
//          -e TEST_EMAIL=loadtest@example.com \
//          -e TEST_PASSWORD='StrongPassword1!' \
//          infrastructure/scripts/k6-load-test.js
// Note: When driving >120 req/min from a single load-generator IP, raise RATE_LIMIT_MAX
// on the isolated staging target for the duration of the load test, then restore 120.

const BASE_URL = __ENV.BASE_URL || "http://localhost:3001";
const TEST_EMAIL = __ENV.TEST_EMAIL || "";
const TEST_PASSWORD = __ENV.TEST_PASSWORD || "";
const COOKIE_NAME = __ENV.COOKIE_NAME || "homestock_session";

export const options = {
  stages: [
    { duration: "30s", target: 10 },
    { duration: "1m", target: 30 },
    { duration: "30s", target: 0 },
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500", "p(99)<1000"],
  },
};

export function setup() {
  if (!TEST_EMAIL || !TEST_PASSWORD) {
    return { householdId: null, sessionCookie: null };
  }

  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD }),
    {
      headers: {
        "Content-Type": "application/json",
        Origin: BASE_URL,
      },
    }
  );
  check(loginRes, { "setup login 200": (r) => r.status === 200 });

  const cookieEntries = loginRes.cookies ? loginRes.cookies[COOKIE_NAME] : null;
  const sessionCookie =
    cookieEntries && cookieEntries.length > 0
      ? `${COOKIE_NAME}=${cookieEntries[0].value}`
      : null;

  if (!sessionCookie) {
    return { householdId: null, sessionCookie: null };
  }

  const hhRes = http.get(`${BASE_URL}/api/households`, {
    headers: { Cookie: sessionCookie },
  });
  if (hhRes.status === 200) {
    const body = hhRes.json();
    const firstId = body?.data?.[0]?.id ?? null;
    return { householdId: firstId, sessionCookie };
  }
  return { householdId: null, sessionCookie };
}

export default function (data) {
  const health = http.get(`${BASE_URL}/health`);
  check(health, { "health 200": (r) => r.status === 200 });

  if (data.householdId && data.sessionCookie) {
    const authParams = { headers: { Cookie: data.sessionCookie } };
    const dash = http.get(
      `${BASE_URL}/api/households/${data.householdId}/dashboard`,
      authParams
    );
    check(dash, { "dashboard 200": (r) => r.status === 200 });

    const inv = http.get(
      `${BASE_URL}/api/households/${data.householdId}/inventory?page=1&pageSize=20`,
      authParams
    );
    check(inv, { "inventory 200": (r) => r.status === 200 });
  }

  sleep(1);
}
