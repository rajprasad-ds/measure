import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { createPortal } from "react-dom";
import { cacheDownloadedImageBlob, getImageRecord, getLocalImageBlob } from "./imageRepository";
import { driveImageStore } from "./driveImageStore";

type Props = {
  imageId?: string;
  alt: string;
  onConnectDrive?: () => Promise<boolean>;
  zoomable?: boolean;
};

type Point = { x: number; y: number };
type ViewerTransform = { scale: number; x: number; y: number };

const imageDownloadFlights = new Map<string, Promise<Blob>>();
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export default function CardImage({ imageId, alt, onConnectDrive, zoomable = false }: Props) {
  const [url, setUrl] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [isConnectingDrive, setIsConnectingDrive] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [isZoomOpen, setIsZoomOpen] = useState(false);
  const [viewerTransform, setViewerTransform] = useState<ViewerTransform>({ scale: 1, x: 0, y: 0 });
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const zoomTriggerRef = useRef<HTMLButtonElement>(null);
  const zoomCloseRef = useRef<HTMLButtonElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef(new Map<number, Point>());
  const gestureRef = useRef<{
    mode: "pan" | "pinch";
    startPoint: Point;
    startOffset: Point;
    startDistance: number;
    startScale: number;
    startMidpoint: Point;
    startCenter: Point;
  } | null>(null);
  const lastTapRef = useRef<{ time: number; point: Point } | null>(null);
  const lastPointerTypeRef = useRef<"mouse" | "touch" | "pen">("mouse");

  useEffect(() => {
    let cancelled = false;
    let objectUrl = "";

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
        const record = await getImageRecord(imageId);
        if (cancelled) return;
        if (!record) {
          setUrl("");
          setLoadError("Photo metadata is unavailable on this device.");
          setLoading(false);
          return;
        }
        const ownerUserId = record.ownerUserId;
        if (!ownerUserId) throw new Error("This photo is not assigned to a Measure account.");
        setUrl("");
        const blob = await getLocalImageBlob(imageId, ownerUserId);
        if (cancelled) return;
        if (blob) {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
          setLoadError(null);
          setLoading(false);
          return;
        }
        if (!record.remoteId || !ownerUserId) {
          setUrl("");
          setLoadError("Photo isn’t downloaded on this device yet.");
          setLoading(false);
          return;
        }
        const downloadKey = `${ownerUserId}:${imageId}`;
        let download = imageDownloadFlights.get(downloadKey);
        if (!download) {
          download = driveImageStore.download(record.remoteId, ownerUserId)
            .then(async (driveBlob) => {
              await cacheDownloadedImageBlob(imageId, ownerUserId, driveBlob);
              return driveBlob;
            })
            .finally(() => imageDownloadFlights.delete(downloadKey));
          imageDownloadFlights.set(downloadKey, download);
        }
        const driveBlob = await download;
        if (cancelled) return;
        objectUrl = URL.createObjectURL(driveBlob);
        setUrl(objectUrl);
        setLoadError(null);
        setLoading(false);
      } catch (error) {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : "Could not load this photo.");
        setLoading(false);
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
      if (event.key === "Escape") closeZoom();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [isZoomOpen]);

  const needsDriveConnection = Boolean(
    loadError?.includes("Google Drive is not connected") ||
    loadError?.includes("authorization needs to be renewed") ||
    loadError?.includes("Reconnect Drive"),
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

  function closeZoom() {
    setIsZoomOpen(false);
    pointersRef.current.clear();
    gestureRef.current = null;
    window.requestAnimationFrame(() => zoomTriggerRef.current?.focus());
  }

  function clampTransform(next: ViewerTransform): ViewerTransform {
    const viewport = viewportRef.current;
    if (!viewport || !naturalSize) return next;
    const { width, height } = viewport.getBoundingClientRect();
    const baseScale = Math.min(width / naturalSize.width, height / naturalSize.height);
    const renderedWidth = naturalSize.width * baseScale * next.scale;
    const renderedHeight = naturalSize.height * baseScale * next.scale;
    return {
      scale: clamp(next.scale, 1, 5),
      x: clamp(next.x, -Math.max(0, (renderedWidth - width) / 2), Math.max(0, (renderedWidth - width) / 2)),
      y: clamp(next.y, -Math.max(0, (renderedHeight - height) / 2), Math.max(0, (renderedHeight - height) / 2)),
    };
  }

  function zoomAt(point: Point, requestedScale: number) {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    const center = { x: rect.width / 2, y: rect.height / 2 };
    const local = { x: point.x - rect.left, y: point.y - rect.top };
    setViewerTransform((current) => {
      const scale = clamp(requestedScale, 1, 5);
      const ratio = scale / current.scale;
      return clampTransform({
        scale,
        x: local.x - center.x - (local.x - center.x - current.x) * ratio,
        y: local.y - center.y - (local.y - center.y - current.y) * ratio,
      });
    });
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = { x: event.clientX, y: event.clientY };
    pointersRef.current.set(event.pointerId, point);
    const points = [...pointersRef.current.values()];
    if (points.length >= 2) {
      const center = midpoint(points[0], points[1]);
      const rect = event.currentTarget.getBoundingClientRect();
      gestureRef.current = {
        mode: "pinch",
        startPoint: point,
        startOffset: { x: viewerTransform.x, y: viewerTransform.y },
        startDistance: Math.max(1, distance(points[0], points[1])),
        startScale: viewerTransform.scale,
        startMidpoint: center,
        startCenter: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      };
    } else {
      gestureRef.current = {
        mode: "pan",
        startPoint: point,
        startOffset: { x: viewerTransform.x, y: viewerTransform.y },
        startDistance: 0,
        startScale: viewerTransform.scale,
        startMidpoint: point,
        startCenter: point,
      };
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(event.pointerId)) return;
    const point = { x: event.clientX, y: event.clientY };
    pointersRef.current.set(event.pointerId, point);
    const gesture = gestureRef.current;
    if (!gesture) return;
    const points = [...pointersRef.current.values()];
    if (points.length >= 2) {
      const center = midpoint(points[0], points[1]);
      const nextScale = clamp(gesture.startScale * distance(points[0], points[1]) / gesture.startDistance, 1, 5);
      const rect = event.currentTarget.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const ratio = nextScale / gesture.startScale;
      setViewerTransform(clampTransform({
        scale: nextScale,
        x: center.x - centerX - (gesture.startMidpoint.x - centerX - gesture.startOffset.x) * ratio,
        y: center.y - centerY - (gesture.startMidpoint.y - centerY - gesture.startOffset.y) * ratio,
      }));
    } else if (gesture.mode === "pan" && gesture.startScale > 1) {
      setViewerTransform(clampTransform({
        scale: gesture.startScale,
        x: gesture.startOffset.x + point.x - gesture.startPoint.x,
        y: gesture.startOffset.y + point.y - gesture.startPoint.y,
      }));
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    pointersRef.current.delete(event.pointerId);
    const points = [...pointersRef.current.values()];
    if (points.length === 1) {
      const point = points[0];
      gestureRef.current = {
        mode: "pan",
        startPoint: point,
        startOffset: { x: viewerTransform.x, y: viewerTransform.y },
        startDistance: 0,
        startScale: viewerTransform.scale,
        startMidpoint: point,
        startCenter: point,
      };
    } else {
      gestureRef.current = null;
    }
  }

  function handleDoubleTap(event: ReactPointerEvent<HTMLDivElement>): boolean {
    lastPointerTypeRef.current = event.pointerType;
    if (event.pointerType === "mouse") return false;
    const now = Date.now();
    const point = { x: event.clientX, y: event.clientY };
    const previous = lastTapRef.current;
    if (previous && now - previous.time < 320 && distance(previous.point, point) < 36) {
      event.preventDefault();
      zoomAt(point, viewerTransform.scale > 1.05 ? 1 : 2.5);
      lastTapRef.current = null;
      return true;
    }
    lastTapRef.current = { time: now, point };
    return false;
  }

  function handleWheel(event: ReactWheelEvent<HTMLDivElement>) {
    event.preventDefault();
    const point = { x: event.clientX, y: event.clientY };
    zoomAt(point, viewerTransform.scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15));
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
    return <p className="image-input-missing">{loading ? "Loading photo…" : loadError ?? "Loading photo…"}</p>;
  }

  const image = (
    <img
      className="card-content-image"
      src={url}
      alt={alt}
      draggable={false}
      onLoad={(event) => setNaturalSize({
        width: event.currentTarget.naturalWidth,
        height: event.currentTarget.naturalHeight,
      })}
    />
  );
  if (!zoomable) return image;

  return (
    <>
      <div className="card-image-zoom-frame" aria-hidden={isZoomOpen}>
        {image}
        <button
          ref={zoomTriggerRef}
          className="card-image-zoom-trigger"
          type="button"
          aria-label={`Open image: ${alt}`}
          disabled={!naturalSize}
          onClick={() => {
            setViewerTransform({ scale: 1, x: 0, y: 0 });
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
          aria-label={`Image viewer: ${alt}`}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeZoom();
          }}
        >
          <button ref={zoomCloseRef} className="card-image-zoom-close" type="button" aria-label="Close image viewer" onClick={closeZoom}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" /></svg>
          </button>
          <div
            ref={viewportRef}
            className="card-image-zoom-viewport"
            onPointerDown={(event) => { if (!handleDoubleTap(event)) handlePointerDown(event); }}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onWheel={handleWheel}
            onDoubleClick={(event) => {
              if (lastPointerTypeRef.current === "mouse") {
                zoomAt({ x: event.clientX, y: event.clientY }, viewerTransform.scale > 1.05 ? 1 : 2.5);
              }
            }}
          >
            <img
              className="card-image-zoomed-image"
              src={url}
              alt={alt}
              draggable={false}
              style={{ transform: `translate3d(${viewerTransform.x}px, ${viewerTransform.y}px, 0) scale(${viewerTransform.scale})` }}
            />
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}