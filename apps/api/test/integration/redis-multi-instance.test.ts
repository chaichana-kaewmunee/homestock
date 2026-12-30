import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { RedisClient } from "bun";
import { DistributedRateLimiter } from "../../src/security/rate-limiter";
import { HouseholdWsHub } from "../../src/websocket/hub";
import { WsTicketStore } from "../../src/websocket/tickets";

const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:56379";

async function canConnectRedis(): Promise<boolean> {
  try {
    const client = new RedisClient(REDIS_URL);
    await client.connect();
    const pong = await client.send("PING", []);
    client.close();
    return String(pong).toUpperCase() === "PONG";
  } catch {
    return false;
  }
}

const redisAvailable = await canConnectRedis();

describe.skipIf(!redisAvailable)("Redis Multi-Instance Scaling", () => {
  const sharedPrefix = `test:rl:${Date.now()}:`;
  const rlA = new DistributedRateLimiter(sharedPrefix);
  const rlB = new DistributedRateLimiter(sharedPrefix);
  const hubA = new HouseholdWsHub();
  const hubB = new HouseholdWsHub();
  const ticketA = new WsTicketStore();
  const ticketB = new WsTicketStore();

  beforeAll(async () => {
    await rlA.connect(REDIS_URL);
    await rlB.connect(REDIS_URL);
    await hubA.attachRedis(REDIS_URL);
    await hubB.attachRedis(REDIS_URL);
    await ticketA.connect(REDIS_URL);
    await ticketB.connect(REDIS_URL);
  });

  afterAll(async () => {
    await ticketA.close();
    await ticketB.close();
    await hubA.detachRedis();
    await hubB.detachRedis();
    await rlA.close();
    await rlB.close();
  });

  it("shares atomic rate-limit quota across 2 independent instances under concurrent load", async () => {
    const key = "shared-client-ip";
    const results = await Promise.all([
      rlA.check(key, 5, 60),
      rlB.check(key, 5, 60),
      rlA.check(key, 5, 60),
      rlB.check(key, 5, 60),
      rlA.check(key, 5, 60),
      rlB.check(key, 5, 60),
      rlA.check(key, 5, 60),
      rlB.check(key, 5, 60),
    ]);

    const allowedCount = results.filter((r) => r.allowed).length;
    const blockedCount = results.filter((r) => !r.allowed).length;
    expect(allowedCount).toBe(5);
    expect(blockedCount).toBe(3);
  });

  it("fans out WebSocket events across instances with zero self-echo duplication and strict household isolation", async () => {
    const receivedA: string[] = [];
    const receivedB: string[] = [];
    const receivedOtherHousehold: string[] = [];

    hubA.register({
      id: "a-1",
      userId: "user-a",
      sessionId: "sess-a",
      subscribedHouseholds: new Set(),
      send: (d) => receivedA.push(d),
      close: () => {},
    });
    hubB.register({
      id: "b-1",
      userId: "user-b",
      sessionId: "sess-b",
      subscribedHouseholds: new Set(),
      send: (d) => receivedB.push(d),
      close: () => {},
    });
    hubB.register({
      id: "b-other",
      userId: "user-other",
      sessionId: "sess-other",
      subscribedHouseholds: new Set(),
      send: (d) => receivedOtherHousehold.push(d),
      close: () => {},
    });

    hubA.subscribe("a-1", "hh-shared");
    hubB.subscribe("b-1", "hh-shared");
    hubB.subscribe("b-other", "hh-other");

    hubA.publishToHousehold("hh-shared", "inventory.item.created", { itemId: "item-1" });

    // Wait briefly for Redis Pub/Sub delivery
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(receivedA.length).toBe(1);
    expect(receivedB.length).toBe(1);
    expect(receivedOtherHousehold.length).toBe(0);
    expect(JSON.parse(receivedB[0]!).payload.itemId).toBe("item-1");
  });

  it("propagates disconnectSession and unsubscribeUserFromHousehold across instances", async () => {
    const closedB: number[] = [];
    const eventsAfterEvict: string[] = [];

    hubB.register({
      id: "b-revoke",
      userId: "user-revoke",
      sessionId: "sess-revoke",
      subscribedHouseholds: new Set(),
      send: (d) => eventsAfterEvict.push(d),
      close: (code) => closedB.push(code ?? 0),
    });
    hubB.subscribe("b-revoke", "hh-evict");

    hubA.disconnectSession("sess-revoke");
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(closedB).toEqual([4001]);
    expect(hubB.getSubscriberCount("hh-evict")).toBe(0);

    hubA.publishToHousehold("hh-evict", "inventory.item.updated", { itemId: "x" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(eventsAfterEvict.length).toBe(0);
  });

  it("NEW-AUD-05 & NEW-AUD-04: targeted publish reaches only target user across instances and isHealthy reports true", async () => {
    expect(await rlA.isHealthy()).toBe(true);
    expect(await rlB.isHealthy()).toBe(true);

    const userAOnB: string[] = [];
    const userBOnB: string[] = [];
    hubB.register({
      id: "b-user-a",
      userId: "target-a",
      subscribedHouseholds: new Set(),
      send: (d) => userAOnB.push(d),
      close: () => {},
    });
    hubB.register({
      id: "b-user-b",
      userId: "target-b",
      subscribedHouseholds: new Set(),
      send: (d) => userBOnB.push(d),
      close: () => {},
    });
    hubB.subscribe("b-user-a", "hh-targeted");
    hubB.subscribe("b-user-b", "hh-targeted");

    hubA.publishToUserInHousehold("target-a", "hh-targeted", "notification.updated", {
      notificationId: "notif-99",
      isRead: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(userAOnB.length).toBe(1);
    expect(userBOnB.length).toBe(0);
  });

  it("DR-04: delivers final removal event atomically before remote unsubscribe on the same Redis control channel", async () => {
    const receivedRemoved: string[] = [];
    hubB.register({
      id: "b-removed",
      userId: "removed-user",
      subscribedHouseholds: new Set(),
      send: (d) => receivedRemoved.push(d),
      close: () => {},
    });
    hubB.subscribe("b-removed", "hh-dr04");

    hubA.unsubscribeUserFromHousehold("removed-user", "hh-dr04", {
      event: "household.member.updated",
      payload: { userId: "removed-user", removed: true },
    });
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(receivedRemoved.length).toBe(1);
    expect(JSON.parse(receivedRemoved[0]!).payload.removed).toBe(true);
    expect(hubB.getSubscriberCount("hh-dr04")).toBe(0);
  });

  it("CW-04: evictHousehold unsubscribes all remote sockets for a deleted household", async () => {
    hubB.register({
      id: "b-del-1",
      userId: "del-u1",
      subscribedHouseholds: new Set(),
      send: () => {},
      close: () => {},
    });
    hubB.register({
      id: "b-del-2",
      userId: "del-u2",
      subscribedHouseholds: new Set(),
      send: () => {},
      close: () => {},
    });
    hubB.subscribe("b-del-1", "hh-deleted");
    hubB.subscribe("b-del-2", "hh-deleted");

    hubA.evictHousehold("hh-deleted");
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(hubB.getSubscriberCount("hh-deleted")).toBe(0);
  });

  it("SA-05: consumes single-use WS auth ticket atomically across 2 instances (GETDEL prevents replay)", async () => {
    const { ticket } = await ticketA.issue({
      userId: "ws-user-1",
      sessionId: "ws-sess-1",
    });

    const [resA, resB] = await Promise.all([
      ticketA.consume(ticket),
      ticketB.consume(ticket),
    ]);
    const succeeded = [resA, resB].filter((r) => r !== null);
    expect(succeeded.length).toBe(1);
    expect(succeeded[0]).toEqual({
      userId: "ws-user-1",
      sessionId: "ws-sess-1",
    });

    // Replay on either instance returns null
    expect(await ticketA.consume(ticket)).toBeNull();
    expect(await ticketB.consume(ticket)).toBeNull();
  });
});
