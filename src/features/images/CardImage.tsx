import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getImageRecord, getLocalImageBlob } from "./imageRepository";
import { driveImageStore } from "./driveImageStore";

type Props = {
  imageId?: string;
  alt: string;
  onConnectDrive?: () => Promise<boolean>;
  zoomable?: boolean;
};

export default function CardImage({ imageId, alt, onConnectDrive, zoomable = false }: Props) {
  const [url, setUrl] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [isConnectingDrive, setIsConnectingDrive] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [isZoomOpen, setIsZoomOpen] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const zoomTriggerRef = useRef<HTMLButtonElement>(null);
  const zoomCloseRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl = "";
    let downloading = false;

    async function load() {
      setNaturalSize(null);
      if (!imageId) {
        setUrl("");
        setLoadError(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const blob = await getLocalImageBlob(imageId);
        if (cancelled) return;
        if (blob) {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
          setLoadError(null);
          setLoading(false);
          return;
        }
        const record = await getImageRecord(imageId);
        if (cancelled) return;
        if (!record?.remoteId) {
          setUrl("");
          setLoadError("Photo isn’t downloaded on this device yet.");
          setLoading(false);
          return;
        }
        downloading = true;
        const driveBlob = await driveImageStore.download(record.remoteId);
        if (cancelled) return;
        objectUrl = URL.createObjectURL(driveBlob);
        setUrl(objectUrl);
        setLoadError(null);
        setLoading(false);
      } catch (error) {
        if (cancelled) return;
        setLoadError(
          error instanceof Error ? error.message : "Could not load this photo.",
        );
        setLoading(false);
      } finally {
        if (!downloading) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageId, retryKey]);

  useEffect(() => {
    if (!isZoomOpen) return;
    zoomCloseRef.current?.focus();
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setIsZoomOpen(false);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isZoomOpen]);

  const needsDriveConnection = Boolean(
    loadError?.includes("Google Drive needs to be connected") ||
    loadError?.includes("authorization expired or was revoked"),
  );

  async function connectDrive() {
    if (!onConnectDrive) return;
    setIsConnectingDrive(true);
    setConnectError(null);
    try {
      if (!(await onConnectDrive())) {
        setConnectError("Google Drive could not be connected. Check Sync for details.");
        return;
      }
      setRetryKey((current) => current + 1);
    } catch (error) {
      setConnectError(error instanceof Error ? error.message : "Could not connect Google Drive.");
    } finally {
      setIsConnectingDrive(false);
    }
  }

  if (!imageId) return null;
  if (!url) {
    if (!loading && needsDriveConnection) {
      return (
        <div className="card-image-unavailable">
          <p className="image-input-missing">
            {onConnectDrive
              ? "Connect Google Drive to view this photo."
              : "Connect Google Drive from Sync to view this photo."}
          </p>
          {onConnectDrive && (
            <button
              className="card-image-drive-connect"
              type="button"
              onClick={() => void connectDrive()}
              disabled={isConnectingDrive}
            >
              {isConnectingDrive
                ? "Connecting…"
                : loadError?.includes("authorization expired")
                  ? "Reconnect Google Drive"
                  : "Connect Google Drive"}
            </button>
          )}
          {connectError && <p className="card-image-connect-error" role="alert">{connectError}</p>}
        </div>
      );
    }
    return (
      <p className="image-input-missing">
        {loading ? "Loading photo…" : loadError ?? "Loading photo…"}
      </p>
    );
  }
  const fitScale = naturalSize
    ? Math.min(1, window.innerWidth / naturalSize.width, window.innerHeight / naturalSize.height)
    : 1;
  const image = (
    <img
      className="card-content-image"
      src={url}
      alt={alt}
      draggable={false}
      onLoad={zoomable ? (event) => {
        setNaturalSize({
          width: event.currentTarget.naturalWidth,
          height: event.currentTarget.naturalHeight,
        });
      } : undefined}
    />
  );
  if (!zoomable) return image;

  function changeZoom(delta: number) {
    setZoomScale((current) => Math.min(4, Math.max(fitScale, current + delta)));
  }

  function closeZoom() {
    setIsZoomOpen(false);
    window.requestAnimationFrame(() => zoomTriggerRef.current?.focus());
  }

  return (
    <>
      <div className="card-image-zoom-frame" aria-hidden={isZoomOpen}>
        {image}
        <button
          ref={zoomTriggerRef}
          className="card-image-zoom-trigger"
          type="button"
          aria-label={`Zoom ${alt}`}
          disabled={!naturalSize}
          onClick={() => {
            setZoomScale(fitScale);
            setIsZoomOpen(true);
          }}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="5.5" />
            <path d="m13 13 4 4M8.5 6v5M6 8.5h5" />
          </svg>
        </button>
      </div>
      {isZoomOpen && createPortal(
        <div
          className="card-image-zoom-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Zoomed image: ${alt}`}
          onClick={closeZoom}
          onWheel={(event) => {
            if (!event.ctrlKey && !event.metaKey) return;
            event.preventDefault();
            changeZoom(event.deltaY < 0 ? 0.25 : -0.25);
          }}
        >
          <div className="card-image-zoom-toolbar" onClick={(event) => event.stopPropagation()}>
            <button type="button" aria-label="Zoom out" disabled={zoomScale <= fitScale} onClick={() => changeZoom(-0.5)}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12" /></svg>
            </button>
            <span>{Math.round(zoomScale * 100)}%</span>
            <button type="button" aria-label="Zoom in" disabled={zoomScale >= 4} onClick={() => changeZoom(0.5)}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10h12M10 4v12" /></svg>
            </button>
            <button type="button" onClick={() => setZoomScale(fitScale)}>Fit</button>
            <button ref={zoomCloseRef} type="button" aria-label="Close zoomed image" onClick={closeZoom}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" /></svg>
            </button>
          </div>
          <div className="card-image-zoom-viewport" onClick={(event) => event.stopPropagation()}>
            <div
              className="card-image-zoom-canvas"
              style={{
                width: `${Math.max(window.innerWidth, (naturalSize?.width ?? window.innerWidth) * zoomScale)}px`,
                height: `${Math.max(window.innerHeight, (naturalSize?.height ?? window.innerHeight) * zoomScale)}px`,
              }}
            >
              <img
                src={url}
                alt={alt}
                draggable={false}
                style={{
                  width: `${(naturalSize?.width ?? window.innerWidth) * zoomScale}px`,
                  height: `${(naturalSize?.height ?? window.innerHeight) * zoomScale}px`,
                }}
              />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
