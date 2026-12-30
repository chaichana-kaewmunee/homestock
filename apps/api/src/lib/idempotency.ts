import { and, eq, lte, or } from "drizzle-orm";
import { db } from "../db/client";
import { idempotencyKeys } from "../db/schema/index";
import { AppError } from "./errors";
import { sha256Hex } from "../security/crypto";

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
// Exceeds Nginx proxy_read_timeout (30s) while recovering crashed claims before 24h (SA-20)
const IN_PROGRESS_LEASE_MS = 60 * 1000;
const MAX_KEY_LENGTH = 128;

/**
 * Deterministic JSON serializer that sorts object keys recursively so semantically
 * identical payloads with differing key orders yield the same requestHash (SA-20).
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const entries = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`);
  return `{${entries.join(",")}}`;
}

export interface IdempotencyOptions<T> {
  request: Request;
  householdId: string;
  userId: string;
  payload: unknown;
  statusCode: number;
  execute: () => Promise<T>;
}

export interface IdempotencyResult<T> {
  statusCode: number;
  body: T;
  replayed: boolean;
}

/**
 * Executes a mutating API action with optional `Idempotency-Key` deduplication (CW-01).
 * - If no header is provided, executes normally.
 * - If the same `(householdId, userId, key)` already exists with matching request hash
 *   and has not expired, replays the stored response without re-running `execute()`.
 * - If the key is reused with a different request payload, throws `409 RESOURCE_CONFLICT`.
 */
export async function withIdempotency<T>(
  opts: IdempotencyOptions<T>
): Promise<IdempotencyResult<T>> {
  const rawKey = opts.request.headers.get("idempotency-key")?.trim();
  if (!rawKey) {
    const body = await opts.execute();
    return { statusCode: opts.statusCode, body, replayed: false };
  }

  if (rawKey.length > MAX_KEY_LENGTH) {
    throw AppError.validation(
      `Idempotency-Key header must be at most ${MAX_KEY_LENGTH} characters`
    );
  }

  const requestHash = sha256Hex(canonicalJsonStringify(opts.payload ?? null));
  const path = new URL(opts.request.url).pathname;
  const method = opts.request.method.toUpperCase();
  const now = new Date();
  const leaseCutoff = new Date(now.getTime() - IN_PROGRESS_LEASE_MS);
  const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS);

  // Lazily clear expired rows or stale in-progress claims (statusCode = 0 past lease)
  // so crashes/restarts never lock a key for 24h (CR-01, HS-08).
  await db
    .delete(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.householdId, opts.householdId),
        eq(idempotencyKeys.userId, opts.userId),
        eq(idempotencyKeys.idempotencyKey, rawKey),
        or(
          lte(idempotencyKeys.expiresAt, now),
          and(
            eq(idempotencyKeys.statusCode, 0),
            lte(idempotencyKeys.createdAt, leaseCutoff)
          )
        )
      )
    );

  // Atomically claim the key before executing the mutation (claim-first).
  // statusCode = 0 is the in-progress sentinel.
  const [claimed] = await db
    .insert(idempotencyKeys)
    .values({
      householdId: opts.householdId,
      userId: opts.userId,
      idempotencyKey: rawKey,
      method,
      path,
      requestHash,
      statusCode: 0,
      responseBody: {},
      expiresAt,
    })
    .onConflictDoNothing({
      target: [
        idempotencyKeys.householdId,
        idempotencyKeys.userId,
        idempotencyKeys.idempotencyKey,
      ],
    })
    .returning({ id: idempotencyKeys.id });

  if (!claimed) {
    const [existing] = await db
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.householdId, opts.householdId),
          eq(idempotencyKeys.userId, opts.userId),
          eq(idempotencyKeys.idempotencyKey, rawKey)
        )
      )
      .limit(1);

    if (!existing) {
      throw AppError.conflict("Idempotency-Key conflict; please retry");
    }
    if (
      existing.requestHash !== requestHash ||
      existing.path !== path ||
      existing.method !== method
    ) {
      throw AppError.conflict(
        "Idempotency-Key was already used with a different request payload"
      );
    }
    if (existing.statusCode === 0) {
      throw AppError.conflict(
        "A request with this Idempotency-Key is already in progress"
      );
    }
    return {
      statusCode: existing.statusCode,
      body: existing.responseBody as T,
      replayed: true,
    };
  }

  let body: T;
  try {
    body = await opts.execute();
    await db
      .update(idempotencyKeys)
      .set({
        statusCode: opts.statusCode,
        responseBody: body as unknown as Record<string, unknown>,
      })
      .where(eq(idempotencyKeys.id, claimed.id));
  } catch (err: unknown) {
    await db
      .delete(idempotencyKeys)
      .where(eq(idempotencyKeys.id, claimed.id))
      .catch(() => {});
    throw err;
  }

  return { statusCode: opts.statusCode, body, replayed: false };
}
