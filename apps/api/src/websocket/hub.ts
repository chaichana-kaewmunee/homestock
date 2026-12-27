import { randomUUID } from "node:crypto";
import type { WsEventEnvelope, WsEventType } from "@homestock/shared";
import { MAX_WS_CONNECTIONS_PER_USER } from "@homestock/shared";

export interface WsClientHandle {
  id: string;
  userId: string;
  sessionId?: string;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
  subscribedHouseholds: Set<string>;
}

export class HouseholdWsHub {
  private readonly clientsById = new Map<string, WsClientHandle>();
  private readonly clientsByUser = new Map<string, Set<string>>();
  private readonly clientsByHousehold = new Map<string, Set<string>>();

  register(client: WsClientHandle): boolean {
    const existing = this.clientsByUser.get(client.userId) ?? new Set<string>();
    if (existing.size >= MAX_WS_CONNECTIONS_PER_USER) {
      return false;
    }
    existing.add(client.id);
    this.clientsByUser.set(client.userId, existing);
    this.clientsById.set(client.id, client);
    return true;
  }

  unregister(clientId: string): void {
    const client = this.clientsById.get(clientId);
    if (!client) return;

    for (const householdId of client.subscribedHouseholds) {
      const set = this.clientsByHousehold.get(householdId);
      if (set) {
        set.delete(clientId);
        if (set.size === 0) {
          this.clientsByHousehold.delete(householdId);
        }
      }
    }

    const userSet = this.clientsByUser.get(client.userId);
    if (userSet) {
      userSet.delete(clientId);
      if (userSet.size === 0) {
        this.clientsByUser.delete(client.userId);
      }
    }

    this.clientsById.delete(clientId);
  }

  subscribe(clientId: string, householdId: string): void {
    const client = this.clientsById.get(clientId);
    if (!client) return;
    client.subscribedHouseholds.add(householdId);
    const set = this.clientsByHousehold.get(householdId) ?? new Set<string>();
    set.add(clientId);
    this.clientsByHousehold.set(householdId, set);
  }

  unsubscribe(clientId: string, householdId: string): void {
    const client = this.clientsById.get(clientId);
    if (client) {
      client.subscribedHouseholds.delete(householdId);
    }
    const set = this.clientsByHousehold.get(householdId);
    if (set) {
      set.delete(clientId);
      if (set.size === 0) {
        this.clientsByHousehold.delete(householdId);
      }
    }
  }

  unsubscribeUserFromHousehold(userId: string, householdId: string): number {
    const userSet = this.clientsByUser.get(userId);
    if (!userSet) return 0;
    let removed = 0;
    for (const clientId of Array.from(userSet)) {
      const client = this.clientsById.get(clientId);
      if (client && client.subscribedHouseholds.has(householdId)) {
        this.unsubscribe(clientId, householdId);
        removed += 1;
      }
    }
    return removed;
  }

  disconnectSession(sessionId: string): number {
    let closed = 0;
    for (const client of Array.from(this.clientsById.values())) {
      if (client.sessionId === sessionId) {
        client.close(4001, "Session revoked");
        this.unregister(client.id);
        closed += 1;
      }
    }
    return closed;
  }

  disconnectUser(userId: string): void {
    const userSet = this.clientsByUser.get(userId);
    if (!userSet) return;
    for (const clientId of Array.from(userSet)) {
      const client = this.clientsById.get(clientId);
      if (client) {
        client.close(4001, "Session revoked");
        this.unregister(clientId);
      }
    }
  }

  publishToHousehold<TPayload extends Record<string, unknown>>(
    householdId: string,
    event: WsEventType,
    payload: TPayload
  ): number {
    const subscribers = this.clientsByHousehold.get(householdId);
    if (!subscribers || subscribers.size === 0) return 0;

    const envelope: WsEventEnvelope<TPayload> = {
      event,
      eventId: randomUUID(),
      householdId,
      occurredAt: new Date().toISOString(),
      payload,
    };

    const serialized = JSON.stringify(envelope);
    let sent = 0;

    for (const clientId of Array.from(subscribers)) {
      const client = this.clientsById.get(clientId);
      if (!client) {
        subscribers.delete(clientId);
        continue;
      }
      try {
        client.send(serialized);
        sent += 1;
      } catch {
        this.unregister(clientId);
      }
    }

    return sent;
  }

  getSubscriberCount(householdId: string): number {
    return this.clientsByHousehold.get(householdId)?.size ?? 0;
  }
}

export const wsHub = new HouseholdWsHub();
