import { supabase } from "../../supabase";
import {
  getLocalImageBlob,
  getPendingImages,
  markImageFailed,
  markImageUploaded,
  markImageUploading,
  resetImageUpload,
} from "./imageRepository";

const API_BASE = "/api/drive";
const BACKOFF_MS = [5_000, 30_000, 2 * 60_000, 10 * 60_000];
const MAX_ATTEMPTS = 8;

export interface ImageStore {
  upload(blob: Blob, meta: { id: string; mime: string; ownerUserId: string }): Promise<{ remoteId: string }>;
  download(remoteId: string, ownerUserId: string): Promise<Blob>;
  remove(remoteId: string, ownerUserId: string): Promise<void>;
  reconnect(ownerUserId: string): Promise<void>;
}

type DriveStatus = { connected: boolean; status: "connected" | "disconnected" | "reauthorization_required"; googleEmail: string | null };
const connectionByOwner = new Map<string, DriveStatus>();
const statusFlights = new Map<string, Promise<DriveStatus>>();
const runningOwners = new Set<string>();
const lastAttemptAtById = new Map<string, number>();

async function getMeasureSession(ownerUserId: string) {
  if (!supabase) throw new Error("Sign in to Measure before using Google Drive.");
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const session = data.session;
  if (!session?.access_token || !session.user?.id) {
    throw new Error("Your Measure sign-in has expired. Sign in again.");
  }
  if (session.user.id !== ownerUserId) {
    throw new Error("This photo belongs to a different Measure account.");
  }
  return session;
}

async function driveRequest(path: string, ownerUserId: string, init: RequestInit = {}): Promise<Response> {
  const session = await getMeasureSession(ownerUserId);
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${session.access_token}`);
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers, cache: "no-store" });
  if (response.status === 401) {
    connectionByOwner.delete(ownerUserId);
    throw new Error("Your Measure sign-in expired. Sign in again before using Google Drive.");
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({})) as { error?: string };
    const message = payload.error ?? `Google Drive request failed (${response.status}).`;
    if (/authorization needs to be renewed|not connected|sign-in/i.test(message)) {
      connectionByOwner.delete(ownerUserId);
    }
    throw new Error(message);
  }
  return response;
}

export async function getDriveConnectionStatus(ownerUserId: string): Promise<DriveStatus> {
  if (!ownerUserId) return { connected: false, status: "disconnected", googleEmail: null };
  const existing = statusFlights.get(ownerUserId);
  if (existing) return existing;
  const flight = (async () => {
    const response = await driveRequest("/status", ownerUserId);
    const status = await response.json() as DriveStatus;
    connectionByOwner.set(ownerUserId, status);
    return status;
  })();
  statusFlights.set(ownerUserId, flight);
  try { return await flight; } finally { statusFlights.delete(ownerUserId); }
}

export function hasDriveAccessToken(ownerUserId?: string): boolean {
  return Boolean(ownerUserId && connectionByOwner.get(ownerUserId)?.connected);
}

export function clearDriveAuthorization(ownerUserId?: string) {
  if (ownerUserId) connectionByOwner.delete(ownerUserId);
  else connectionByOwner.clear();
  statusFlights.clear();
}

export async function prepareDriveConnection(ownerUserId?: string): Promise<DriveStatus | void> {
  if (!ownerUserId) return;
  return getDriveConnectionStatus(ownerUserId);
}

export class DriveImageStore implements ImageStore {
  async upload(blob: Blob, meta: { id: string; mime: string; ownerUserId: string }): Promise<{ remoteId: string }> {
    const form = new FormData();
    form.append("imageId", meta.id);
    form.append("mime", meta.mime);
    form.append("file", blob, `${meta.id}.jpg`);
    const response = await driveRequest("/upload", meta.ownerUserId, { method: "POST", body: form });
    return response.json() as Promise<{ remoteId: string }>;
  }

  async download(remoteId: string, ownerUserId: string): Promise<Blob> {
    const response = await driveRequest("/download", ownerUserId, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ remoteId }),
    });
    return response.blob();
  }

  async remove(remoteId: string, ownerUserId: string): Promise<void> {
    await driveRequest(`/files/${encodeURIComponent(remoteId)}`, ownerUserId, { method: "DELETE" });
  }

  async reconnect(ownerUserId: string): Promise<void> {
    const session = await getMeasureSession(ownerUserId);
    const response = await fetch(`${API_BASE}/oauth/start`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        "Content-Type": "application/json",
      },
      cache: "no-store",
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(payload.error ?? "Could not start Google Drive authorization.");
    }
    const payload = await response.json() as { authorizationUrl?: string };
    if (!payload.authorizationUrl) throw new Error("Google did not provide an authorization URL.");
    window.location.assign(payload.authorizationUrl);
  }

  async disconnect(ownerUserId: string): Promise<void> {
    await driveRequest("/disconnect", ownerUserId, { method: "POST" });
    connectionByOwner.delete(ownerUserId);
  }
}

export const driveImageStore = new DriveImageStore();

function backoffFor(attempts: number): number {
  if (attempts <= 0) return 0;
  return BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
}

export async function retryFailedUploads(ownerUserId: string): Promise<void> {
  const pending = await getPendingImages(ownerUserId);
  for (const image of pending) {
    if (image.status === "failed" || image.status === "uploading") {
      await resetImageUpload(image.id, ownerUserId);
      lastAttemptAtById.delete(image.id);
    }
  }
}

export type UploadQueueProgress = {
  completed: number;
  total: number;
  failed: number;
  currentImageId: string | null;
};

export async function processUploadQueue(
  ownerUserId: string,
  store: ImageStore = driveImageStore,
  onProgress?: (progress: UploadQueueProgress) => void,
): Promise<void> {
  if (!ownerUserId) throw new Error("A signed-in account is required to upload photos.");
  if (runningOwners.has(ownerUserId)) return;
  runningOwners.add(ownerUserId);
  try {
    const pending = await getPendingImages(ownerUserId);
    if (pending.length === 0) {
      onProgress?.({ completed: 0, total: 0, failed: 0, currentImageId: null });
      return;
    }
    if (store === driveImageStore && !hasDriveAccessToken(ownerUserId)) {
      const status = await getDriveConnectionStatus(ownerUserId);
      if (!status.connected) throw new Error("Google Drive is not connected. Connect it to back up photos.");
    }
    const now = Date.now();
    const eligible = pending.filter((image) =>
      now >= (lastAttemptAtById.get(image.id) ?? 0) + backoffFor(image.attempts ?? 0) &&
      (image.attempts ?? 0) < MAX_ATTEMPTS,
    );
    let completed = 0;
    let failed = 0;
    onProgress?.({ completed, total: eligible.length, failed, currentImageId: null });

    for (const image of pending) {
      const lastTry = lastAttemptAtById.get(image.id) ?? 0;
      if (now < lastTry + backoffFor(image.attempts ?? 0) || (image.attempts ?? 0) >= MAX_ATTEMPTS) continue;
      onProgress?.({ completed, total: eligible.length, failed, currentImageId: image.id });
      const blob = await getLocalImageBlob(image.id, ownerUserId);
      if (!blob) {
        await markImageFailed(image.id, ownerUserId, "Local photo is no longer available.");
        completed += 1;
        failed += 1;
        onProgress?.({ completed, total: eligible.length, failed, currentImageId: null });
        continue;
      }
      lastAttemptAtById.set(image.id, Date.now());
      await markImageUploading(image.id, ownerUserId);
      try {
        const { remoteId } = await store.upload(blob, { id: image.id, mime: image.mime, ownerUserId });
        await markImageUploaded(image.id, ownerUserId, remoteId);
        lastAttemptAtById.delete(image.id);
        completed += 1;
        onProgress?.({ completed, total: eligible.length, failed, currentImageId: null });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upload failed.";
        if (/authorization|not connected|sign-in/i.test(message)) {
          await resetImageUpload(image.id, ownerUserId);
          break;
        }
        await markImageFailed(image.id, ownerUserId, message);
        completed += 1;
        failed += 1;
        onProgress?.({ completed, total: eligible.length, failed, currentImageId: null });
      }
    }
  } finally {
    runningOwners.delete(ownerUserId);
  }
}

export function isUploadQueueRunning(): boolean {
  return runningOwners.size > 0;
}
