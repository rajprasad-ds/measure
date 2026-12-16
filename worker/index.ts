interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REDIRECT_URI: string;
  TOKEN_ENCRYPTION_KEY: string;
  ALLOWED_APP_ORIGINS: string;
}

type AuthenticatedUser = { id: string; email?: string };

class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "HttpError";
  }
}
type DriveConnection = {
  user_id: string;
  google_email: string | null;
  google_subject: string | null;
  token_ciphertext: string;
  token_iv: string;
  status: string;
  scopes: string[];
  connected_at: string;
};

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_API = "https://www.googleapis.com/drive/v3";
const FOLDER_NAME = "JEE Practice";
const ACCESS_TOKEN_SAFETY_MS = 60_000;
const accessTokens = new Map<string, { token: string; expiresAt: number }>();
const refreshFlights = new Map<string, Promise<string>>();

function allowedOrigins(env: Env): string[] {
  return env.ALLOWED_APP_ORIGINS.split(",").map((value) => value.trim()).filter(Boolean);
}

function corsHeaders(request: Request, env: Env): Headers {
  const headers = new Headers({ "Vary": "Origin" });
  const origin = request.headers.get("Origin");
  if (origin && allowedOrigins(env).includes(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    headers.set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    headers.set("Access-Control-Max-Age", "86400");
  }
  return headers;
}

function json(data: unknown, status = 200, headers?: Headers): Response {
  const result = new Headers(headers);
  result.set("Content-Type", "application/json; charset=utf-8");
  result.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { status, headers: result });
}

function randomToken(bytes = 32): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(data, (value) => value.toString(16).padStart(2, "0")).join("");
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function toArrayBuffer(value: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(value.byteLength);
  copy.set(value);
  return copy.buffer;
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Base64Url(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return toBase64(digest).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
}

async function encryptionKey(env: Env): Promise<CryptoKey> {
  const raw = fromBase64(env.TOKEN_ENCRYPTION_KEY);
  if (raw.byteLength !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  return crypto.subtle.importKey("raw", toArrayBuffer(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function encryptToken(token: string, env: Env, userId: string): Promise<{ token_ciphertext: string; token_iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(`measure-google-drive-refresh-token-v1:${userId}`) },
    await encryptionKey(env),
    new TextEncoder().encode(token),
  );
  return { token_ciphertext: toBase64(new Uint8Array(encrypted)), token_iv: toBase64(iv) };
}

async function decryptToken(connection: DriveConnection, env: Env): Promise<string> {
  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: toArrayBuffer(fromBase64(connection.token_iv)),
      additionalData: new TextEncoder().encode(`measure-google-drive-refresh-token-v1:${connection.user_id}`),
    },
    await encryptionKey(env),
    toArrayBuffer(fromBase64(connection.token_ciphertext)),
  );
  return new TextDecoder().decode(decrypted);
}

function supabaseHeaders(env: Env): HeadersInit {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
  };
}

async function dbRequest<T>(env: Env, path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { ...supabaseHeaders(env), ...(init.headers ?? {}) },
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Credential storage request failed (${response.status}): ${detail.slice(0, 300)}`);
  }
  const responseText = await response.text();
  if (!responseText) return undefined as T;
  return JSON.parse(responseText) as T;
}

async function authenticate(request: Request, env: Env): Promise<AuthenticatedUser> {
  const authorization = request.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) throw new HttpError("Sign in to Measure to use Google Drive.", 401);
  const response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: authorization },
  });
  if (!response.ok) throw new HttpError("Your Measure sign-in has expired. Sign in again.", 401);
  const user = await response.json() as AuthenticatedUser;
  if (!user.id) throw new HttpError("Could not verify the signed-in Measure account.", 401);
  return user;
}

function redirectWithStatus(returnTo: string, status: string): Response {
  const target = new URL(returnTo);
  target.searchParams.set("drive_connection", status);
  return Response.redirect(target.toString(), 302);
}

async function startOAuth(request: Request, env: Env, user: AuthenticatedUser): Promise<Response> {
  const origin = request.headers.get("Origin") ?? "";
  if (!allowedOrigins(env).includes(origin)) return json({ error: "This app origin is not allowed to connect Google Drive." }, 403);
  // Remove expired one-time OAuth state rows opportunistically; the indexed
  // expiry column keeps this cleanup bounded to stale authorizations.
  await dbRequest(env, `google_drive_oauth_states?expires_at=lt.${encodeURIComponent(new Date().toISOString())}`, { method: "DELETE" });
  const state = randomToken();
  const codeVerifier = randomToken(32);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  await dbRequest(env, "google_drive_oauth_states", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      state_hash: await sha256(state),
      user_id: user.id,
      return_to: origin,
      code_verifier: codeVerifier,
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    }),
  });
  const callback = new URL(env.GOOGLE_REDIRECT_URI);
  const authorize = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorize.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: callback.toString(),
    response_type: "code",
    scope: `openid email ${DRIVE_SCOPE}`,
    access_type: "offline",
    // Explicit reconnects may switch Google accounts. Request consent so a
    // refresh token is issued for the selected account when necessary.
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  }).toString();
  return json({ authorizationUrl: authorize.toString() });
}

async function finishOAuth(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code");
  const oauthError = url.searchParams.get("error");
  const stateHash = await sha256(state);
  const consumed = await dbRequest<Array<{ user_id: string; return_to: string; code_verifier: string; expires_at: string }>>(
    env,
    "rpc/consume_google_drive_oauth_state",
    { method: "POST", body: JSON.stringify({ p_state_hash: stateHash }) },
  );
  const pending = consumed[0];
  if (!pending || Date.parse(pending.expires_at) < Date.now()) {
    return new Response("This Google Drive authorization link has expired. Return to Measure and connect again.", { status: 400 });
  }
  if (oauthError || !code) return redirectWithStatus(pending.return_to, "error");

  try {
    const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        code_verifier: pending.code_verifier,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: env.GOOGLE_REDIRECT_URI,
        grant_type: "authorization_code",
      }),
    });
    const tokens = await tokenResponse.json() as {
      access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string;
    };
    if (!tokenResponse.ok || !tokens.access_token) throw new Error(tokens.error ?? "Google did not return an access token.");

    const profileResponse = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (!profileResponse.ok) throw new Error("Could not verify the Google account that authorized Drive.");
    const profile = await profileResponse.json() as { id?: string; email?: string };
    if (!profile.id) throw new Error("Google did not provide a stable account identifier.");
    const existing = await dbRequest<DriveConnection[]>(
      env,
      `google_drive_connections?user_id=eq.${encodeURIComponent(pending.user_id)}&select=*`,
    );
    const previous = existing[0];
    const googleEmail = profile.email ?? null;
    const googleSubject = profile.id ?? null;
    const grantedScopes = (tokens.scope ?? `${DRIVE_SCOPE} openid email`).split(" ").filter(Boolean);
    if (!grantedScopes.includes(DRIVE_SCOPE)) {
      throw new Error("Google Drive permission was not granted. Please reconnect and approve Drive access.");
    }
    if (
      !tokens.refresh_token &&
      previous &&
      ((previous.google_subject && googleSubject && previous.google_subject !== googleSubject) ||
        (!previous.google_subject && previous.google_email && googleEmail &&
          previous.google_email.toLowerCase() !== googleEmail.toLowerCase()))
    ) {
      throw new Error("Google did not issue a new refresh token for the selected account. Retry the connection.");
    }
    const refreshToken = tokens.refresh_token ?? (previous ? await decryptToken(previous, env) : null);
    if (!refreshToken) throw new Error("Google did not provide a refresh token. Please retry and approve Drive access.");
    const encrypted = await encryptToken(refreshToken, env, pending.user_id);
    await dbRequest(env, "google_drive_connections?on_conflict=user_id", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        user_id: pending.user_id,
        google_email: googleEmail ?? previous?.google_email ?? null,
        google_subject: googleSubject ?? previous?.google_subject ?? null,
        ...encrypted,
        status: "connected",
        scopes: grantedScopes,
        connected_at: previous?.connected_at ?? new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
    });
    accessTokens.delete(pending.user_id);
    return redirectWithStatus(pending.return_to, "success");
  } catch (error) {
    console.error(
      "[Google Drive OAuth callback failed]",
      error instanceof Error ? error.message : String(error)
    );
    return redirectWithStatus(pending.return_to, "error");
  }
}

async function getConnection(env: Env, userId: string): Promise<DriveConnection | null> {
  const rows = await dbRequest<DriveConnection[]>(
    env,
    `google_drive_connections?user_id=eq.${encodeURIComponent(userId)}&select=*`,
  );
  return rows[0] ?? null;
}

async function getAccessToken(env: Env, userId: string): Promise<string> {
  const cached = accessTokens.get(userId);
  if (cached && cached.expiresAt - Date.now() > ACCESS_TOKEN_SAFETY_MS) return cached.token;
  const inFlight = refreshFlights.get(userId);
  if (inFlight) return inFlight;

  const flight = (async () => {
    const connection = await getConnection(env, userId);
    if (!connection || connection.status !== "connected") throw new HttpError("Google Drive is not connected. Connect it in Measure to continue.", 409);
    if (!connection.scopes?.includes(DRIVE_SCOPE)) {
      await dbRequest(env, `google_drive_connections?user_id=eq.${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "reauthorization_required", updated_at: new Date().toISOString() }),
      });
      throw new HttpError("Google Drive authorization needs to be renewed because the required permission is missing. Reconnect Drive in Measure.", 409);
    }
    const refreshToken = await decryptToken(connection, env);
    const response = await fetch(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
    });
    const tokens = await response.json() as { access_token?: string; expires_in?: number; refresh_token?: string; error?: string };
    if (!response.ok || !tokens.access_token) {
      if (tokens.error === "invalid_grant") {
        await dbRequest(env, `google_drive_connections?user_id=eq.${encodeURIComponent(userId)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: "reauthorization_required", updated_at: new Date().toISOString() }),
        });
        accessTokens.delete(userId);
        throw new HttpError("Google Drive authorization needs to be renewed. Reconnect Drive in Measure.", 409);
      }
      throw new Error("Google Drive could not refresh its authorization. Please retry.");
    }
    if (tokens.refresh_token) {
      const rotated = await encryptToken(tokens.refresh_token, env, userId);
      await dbRequest(env, `google_drive_connections?user_id=eq.${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: JSON.stringify({ ...rotated, updated_at: new Date().toISOString() }),
      });
    }
    const expiresAt = Date.now() + Math.max(0, (tokens.expires_in ?? 3600) * 1000);
    accessTokens.set(userId, { token: tokens.access_token, expiresAt });
    return tokens.access_token;
  })();
  refreshFlights.set(userId, flight);
  try { return await flight; } finally { refreshFlights.delete(userId); }
}

async function authorizedGoogleFetch(
  env: Env,
  userId: string,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const send = async () => {
    const token = await getAccessToken(env, userId);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    return fetch(url, { ...init, headers });
  };
  let response = await send();
  if (response.status === 401) {
    accessTokens.delete(userId);
    response = await send();
  }
  if (response.status === 401) {
    await dbRequest(env, `google_drive_connections?user_id=eq.${encodeURIComponent(userId)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "reauthorization_required", updated_at: new Date().toISOString() }),
    });
    accessTokens.delete(userId);
    throw new HttpError("Google Drive authorization needs to be renewed. Reconnect Drive in Measure.", 409);
  }
  return response;
}

async function driveFetch(env: Env, userId: string, path: string, init: RequestInit = {}): Promise<Response> {
  return authorizedGoogleFetch(env, userId, `${GOOGLE_API}/${path}`, init);
}

async function getOrCreateFolder(env: Env, userId: string): Promise<string> {
  const query = new URLSearchParams({
    q: `mimeType='application/vnd.google-apps.folder' and name='${FOLDER_NAME}' and trashed=false`,
    fields: "files(id,name)",
    pageSize: "10",
  });
  const search = await driveFetch(env, userId, `files?${query}`);
  if (!search.ok) throw new Error(`Google Drive folder lookup failed (${search.status}).`);
  const result = await search.json() as { files?: Array<{ id: string }> };
  if (result.files?.[0]?.id) return result.files[0].id;
  const created = await driveFetch(env, userId, "files", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }),
  });
  if (!created.ok) throw new Error(`Google Drive folder creation failed (${created.status}).`);
  const folder = await created.json() as { id: string };
  return folder.id;
}

async function handleDriveApi(request: Request, env: Env, user: AuthenticatedUser): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === "/api/drive/status" && request.method === "GET") {
    const connection = await getConnection(env, user.id);
    return json({
      connected: connection?.status === "connected",
      status: connection?.status ?? "disconnected",
      googleEmail: connection?.google_email ?? null,
    });
  }
  if (url.pathname === "/api/drive/oauth/start" && request.method === "POST") {
    return startOAuth(request, env, user);
  }
  if (url.pathname === "/api/drive/download" && request.method === "POST") {
    const body = await request.json() as { remoteId?: string };
    if (!body.remoteId || !/^[a-zA-Z0-9_-]{5,200}$/.test(body.remoteId)) return json({ error: "Invalid Drive file ID." }, 400);
    const response = await driveFetch(env, user.id, `files/${encodeURIComponent(body.remoteId)}?alt=media`);
    if (!response.ok) return json({ error: `Google Drive download failed (${response.status}).` }, response.status === 404 ? 404 : 502);
    return new Response(response.body, {
      headers: {
        "Content-Type": response.headers.get("Content-Type") ?? "application/octet-stream",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  if (url.pathname === "/api/drive/upload" && request.method === "POST") {
    const form = await request.formData();
    const file = form.get("file");
    const imageId = String(form.get("imageId") ?? "");
    const mime = String(form.get("mime") ?? "image/jpeg");
    if (!(file instanceof File) || !/^[a-f0-9-]{20,80}$/i.test(imageId)) return json({ error: "Invalid photo upload." }, 400);
    const folderId = await getOrCreateFolder(env, user.id);
    const metadata = new Blob([JSON.stringify({ name: `${imageId}.${mime.split("/")[1] ?? "jpg"}`, parents: [folderId] })], { type: "application/json" });
    const upload = new FormData();
    upload.append("metadata", metadata);
    upload.append("file", file, `${imageId}.jpg`);
    const response = await authorizedGoogleFetch(
      env,
      user.id,
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id",
      { method: "POST", body: upload },
    );
    if (!response.ok) return json({ error: `Google Drive upload failed (${response.status}).` }, 502);
    const result = await response.json() as { id: string };
    return json({ remoteId: result.id });
  }
  if (url.pathname.startsWith("/api/drive/files/") && request.method === "DELETE") {
    const remoteId = url.pathname.slice("/api/drive/files/".length);
    if (!/^[a-zA-Z0-9_-]{5,200}$/.test(remoteId)) return json({ error: "Invalid Drive file ID." }, 400);
    const response = await driveFetch(env, user.id, `files/${encodeURIComponent(remoteId)}`, { method: "DELETE" });
    if (!response.ok && response.status !== 404) return json({ error: `Google Drive delete failed (${response.status}).` }, 502);
    return json({ deleted: true });
  }
  if (url.pathname === "/api/drive/disconnect" && request.method === "POST") {
    const connection = await getConnection(env, user.id);
    if (connection) {
      const refreshToken = await decryptToken(connection, env);
      await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refreshToken }),
      }).catch(() => undefined);
      await dbRequest(env, `google_drive_connections?user_id=eq.${encodeURIComponent(user.id)}`, { method: "DELETE" });
    }
    accessTokens.delete(user.id);
    return json({ disconnected: true });
  }
  return json({ error: "Drive API route not found." }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/drive/oauth/callback" && request.method === "GET") {
      return finishOAuth(request, env);
    }
    const headers = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (!url.pathname.startsWith("/api/drive/")) return env.ASSETS.fetch(request);

    try {
      const user = await authenticate(request, env);
      const response = await handleDriveApi(request, env, user);
      const merged = new Headers(response.headers);
      headers.forEach((value, key) => merged.set(key, value));
      return new Response(response.body, { status: response.status, headers: merged });
    } catch (error) {
      return json(
        { error: error instanceof Error ? error.message : "Google Drive request failed." },
        error instanceof HttpError ? error.status : 400,
        headers,
      );
    }
  },
};
