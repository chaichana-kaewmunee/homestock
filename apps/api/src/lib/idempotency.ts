import { and, eq, gt } from "drizzle-orm";
import { db } from "../db/client";
import { idempotencyKeys } from "../db/schema/index";
import { AppError, isPgErrorCode } from "./errors";
import { sha256Hex } from "../security/crypto";

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_KEY_LENGTH = 128;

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

  const requestHash = sha256Hex(JSON.stringify(opts.payload ?? null));
  const path = new URL(opts.request.url).pathname;
  const now = new Date();

  const [existing] = await db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.householdId, opts.householdId),
        eq(idempotencyKeys.userId, opts.userId),
        eq(idempotencyKeys.idempotencyKey, rawKey),
        gt(idempotencyKeys.expiresAt, now)
      )
    )
    .limit(1);

  if (existing) {
    if (existing.requestHash !== requestHash || existing.path !== path) {
      throw AppError.conflict(
        "Idempotency-Key was already used with a different request payload"
      );
    }
    return {
      statusCode: existing.statusCode,
      body: existing.responseBody as T,
      replayed: true,
    };
  }

  const body = await opts.execute();
  const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_MS);

  try {
    await db.insert(idempotencyKeys).values({
      householdId: opts.householdId,
      userId: opts.userId,
      idempotencyKey: rawKey,
      method: opts.request.method.toUpperCase(),
      path,
      requestHash,
      statusCode: opts.statusCode,
      responseBody: body as unknown as Record<string, unknown>,
      expiresAt,
    });
  } catch (err: unknown) {
    if (isPgErrorCode(err, "23505")) {
      const [raced] = await db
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
      if (raced && raced.requestHash === requestHash && raced.path === path) {
        return {
          statusCode: raced.statusCode,
          body: raced.responseBody as T,
          replayed: true,
        };
      }
      throw AppError.conflict(
        "Idempotency-Key was already used with a different request payload"
      );
    }
    throw err;
  }

  return { statusCode: opts.statusCode, body, replayed: false };
}
