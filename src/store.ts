/**
 * Shared storage for serverless hosting. Vercel may serve each request from a different instance, so
 * sessions (login state, tokens) and inspector traces cannot live in process memory there. This talks to
 * Redis over the Upstash REST API. Values are encrypted with a key derived from SESSION_SECRET, because
 * they contain access tokens.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import session from "express-session";

// Captured at load time, so DEBUG_HTTP (which replaces globalThis.fetch later) never prints store traffic.
const realFetch = globalThis.fetch;

export interface KvStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  expire(key: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
}

export function createRedisStore(url: string, token: string, secret: string): KvStore {
  const key = createHash("sha256").update(`f1agent-store:${secret}`).digest();

  const seal = (value: unknown): string => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
  };

  const open = <T>(sealed: string): T | undefined => {
    try {
      const raw = Buffer.from(sealed, "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 });
      decipher.setAuthTag(raw.subarray(12, 28));
      return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8")) as T;
    } catch {
      return undefined; // wrong or rotated secret: treat as absent
    }
  };

  const command = async (args: Array<string | number>): Promise<unknown> => {
    const res = await realFetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(args),
    });
    if (!res.ok) throw new Error(`Redis request failed (${res.status})`);
    return ((await res.json()) as { result?: unknown }).result;
  };

  return {
    async get<T>(k: string) {
      const result = await command(["GET", k]);
      return typeof result === "string" ? open<T>(result) : undefined;
    },
    async set(k, value, ttl) {
      await command(["SET", k, seal(value), "EX", ttl]);
    },
    async expire(k, ttl) {
      await command(["EXPIRE", k, ttl]);
    },
    async del(k) {
      await command(["DEL", k]);
    },
  };
}

/** express-session store on top of a KvStore. */
export class KvSessionStore extends session.Store {
  constructor(
    private readonly kv: KvStore,
    private readonly ttlSeconds: number,
  ) {
    super();
  }

  private key = (sid: string) => `f1agent:sess:${sid}`;

  get(sid: string, cb: (err: unknown, sess?: session.SessionData | null) => void): void {
    this.kv.get<session.SessionData>(this.key(sid)).then(
      (s) => cb(null, s ?? null),
      (err) => cb(err),
    );
  }

  set(sid: string, sess: session.SessionData, cb?: (err?: unknown) => void): void {
    this.kv.set(this.key(sid), sess, this.ttlSeconds).then(() => cb?.(), (err) => cb?.(err));
  }

  destroy(sid: string, cb?: (err?: unknown) => void): void {
    this.kv.del(this.key(sid)).then(() => cb?.(), (err) => cb?.(err));
  }

  touch(sid: string, _sess: session.SessionData, cb?: () => void): void {
    this.kv.expire(this.key(sid), this.ttlSeconds).then(() => cb?.(), () => cb?.());
  }
}
