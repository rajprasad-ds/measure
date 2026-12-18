import { driveImageStore } from "./driveImageStore";
import { cacheDownloadedImageBlob } from "./imageRepository";

// Share downloads between revision preflight and visible CardImage components.
// The owner is part of the key so accounts can never share an in-flight blob.
const imageDownloadFlights = new Map<string, Promise<Blob>>();

export function downloadAndCacheImageBlob(
  imageId: string,
  remoteId: string,
  ownerUserId: string,
): Promise<Blob> {
  if (!imageId || !remoteId || !ownerUserId) {
    return Promise.reject(new Error("A photo, Drive file, and Measure account are required."));
  }
  const key = `${ownerUserId}:${imageId}`;
  const existing = imageDownloadFlights.get(key);
  if (existing) return existing;

  const download = driveImageStore.download(remoteId, ownerUserId)
    .then(async (blob) => {
      await cacheDownloadedImageBlob(imageId, ownerUserId, blob);
      return blob;
    })
    .finally(() => imageDownloadFlights.delete(key));
  imageDownloadFlights.set(key, download);
  return download;
}
