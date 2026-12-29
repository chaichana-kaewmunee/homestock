import { useEffect, useRef, useState, type FormEvent } from "react";
import { Camera } from "lucide-react";
import { Alert, Button, Input, Modal } from "./ui/index";

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<DetectedBarcode[]>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

export function BarcodeScannerModal({
  open,
  onClose,
  onDetected,
}: {
  open: boolean;
  onClose: () => void;
  onDetected: (barcode: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [manualCode, setManualCode] = useState("");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCameraError(null);
    setCameraActive(false);

    if (
      typeof window === "undefined" ||
      !window.BarcodeDetector ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setCameraError(
        "Camera barcode scanning is not supported in this browser. Enter a barcode manually below."
      );
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play();
          setCameraActive(true);
        }
        const detector = new window.BarcodeDetector!({
          formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code"],
        });
        timer = setInterval(async () => {
          if (cancelled || !videoRef.current || videoRef.current.readyState < 2) {
            return;
          }
          try {
            const results = await detector.detect(videoRef.current);
            const value = results[0]?.rawValue?.trim();
            if (value) {
              onDetected(value);
              onClose();
            }
          } catch {
            // Ignore transient frame detection errors
          }
        }, 350);
      } catch {
        if (!cancelled) {
          setCameraError(
            "Unable to access camera. Check permissions or enter the barcode manually below."
          );
        }
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
      }
    };
  }, [open, onClose, onDetected]);

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = manualCode.trim();
    if (!trimmed) return;
    onDetected(trimmed);
    setManualCode("");
    onClose();
  };

  return (
    <Modal open={open} title="Scan barcode" onClose={onClose}>
      <div className="space-y-4">
        {cameraError ? (
          <Alert variant="info" message={cameraError} />
        ) : (
          <div className="relative overflow-hidden rounded-lg border border-stone-200 bg-stone-950 aspect-video flex items-center justify-center">
            <video
              ref={videoRef}
              muted
              playsInline
              className="h-full w-full object-cover"
            />
            {!cameraActive && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-stone-300">
                <Camera className="h-5 w-5" aria-hidden="true" />
                <span>Starting camera...</span>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleManualSubmit} className="space-y-3">
          <Input
            label="Or enter barcode manually"
            placeholder="e.g. 8850123456789"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!manualCode.trim()}>
              Use barcode
            </Button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
