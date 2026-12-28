import { randomBytes } from "node:crypto";

export interface Config {
  port: number;
  /** Okta Agent Gateway MCP endpoint (or, in dev mode only, a local MCP server). */
  gatewayUrl: string;
  /** Issuer of the gateway's custom authorization server (users log in here). */
  issuer: string;
  /** Okta org URL (authorization server for the optional System Log sign-in). */
  orgUrl: string;
  clientId: string;
  /** Display name of the registered agent, shown next to its client id in the UI. */
  agentName: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string;
  sessionSecret: string;
  secureCookies: boolean;
  /** Local development only: skip Okta login and call the gateway URL without a token. */
  devNoAuth: boolean;
  /** Upstash Redis REST endpoint for sessions and traces. Required on Vercel. */
  redis?: { url: string; token: string };
  anthropicApiKey?: string;
  anthropicBaseUrl?: string;
  llmModel: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // `vercel dev` also sets VERCEL, but serves plain http on localhost.
  const vercel = Boolean(env.VERCEL) && env.VERCEL_ENV !== "development";
  const production = env.NODE_ENV === "production" || Boolean(env.RENDER) || vercel;
  const devNoAuth = env.DEV_NO_AUTH === "true";
  if (devNoAuth && production) {
    throw new Error("DEV_NO_AUTH=true is not allowed in production, on Vercel or on Render.");
  }

  const missing: string[] = [];
  const need = (key: string): string => {
    const v = env[key]?.trim();
    if (!v) missing.push(key);
    return v ?? "";
  };

  const gatewayUrl = need("GATEWAY_URL");
  const issuer = devNoAuth ? (env.OKTA_ISSUER ?? "") : need("OKTA_ISSUER");
  const clientId = devNoAuth ? (env.AGENT_CLIENT_ID ?? "") : need("AGENT_CLIENT_ID");
  const clientSecret = devNoAuth ? (env.AGENT_CLIENT_SECRET ?? "") : need("AGENT_CLIENT_SECRET");
  const redirectUri = devNoAuth ? (env.AGENT_REDIRECT_URI ?? "") : need("AGENT_REDIRECT_URI");
  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(", ")}`);

  let sessionSecret = env.SESSION_SECRET?.trim() ?? "";
  if (!sessionSecret) {
    if (production) throw new Error("SESSION_SECRET is required in production.");
    sessionSecret = randomBytes(32).toString("hex"); // dev only: sessions reset on restart
  }

  // The Vercel Marketplace integration uses the KV_ names; Upstash itself uses the UPSTASH_ names.
  const redisUrl = (env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL)?.trim();
  const redisToken = (env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN)?.trim();
  const redis = redisUrl && redisToken ? { url: redisUrl.replace(/\/$/, ""), token: redisToken } : undefined;
  if (vercel && !redis) {
    throw new Error("Redis is required on Vercel: set KV_REST_API_URL and KV_REST_API_TOKEN (or the UPSTASH_REDIS_REST_ pair).");
  }

  return {
    redis,
    port: Number(env.PORT ?? 3000),
    gatewayUrl,
    issuer: issuer.replace(/\/$/, ""),
    orgUrl: orgUrlOf(env.OKTA_ORG_URL, issuer),
    clientId,
    agentName: env.AGENT_NAME?.trim() || "Formula 1 Agent",
    clientSecret,
    redirectUri,
    scopes: env.AUTH_SCOPES?.trim() || "openid profile",
    sessionSecret,
    secureCookies: production,
    devNoAuth,
    anthropicApiKey: env.ANTHROPIC_API_KEY?.trim() || undefined,
    anthropicBaseUrl: env.ANTHROPIC_BASE_URL?.trim() || undefined,
    llmModel: env.LLM_MODEL?.trim() || "claude-haiku-4-5-20251001",
  };
}

/** OKTA_ORG_URL if set, otherwise the origin of the issuer (https://tenant.okta.com/oauth2/aus... gives https://tenant.okta.com). */
function orgUrlOf(explicit: string | undefined, issuer: string): string {
  const raw = explicit?.trim() || issuer;
  try {
    return new URL(raw).origin;
  } catch {
    return "";
  }
}
