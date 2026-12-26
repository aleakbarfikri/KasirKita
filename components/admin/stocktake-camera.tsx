"use client";

import { useEffect, useRef, useState } from "react";
import type { IScannerControls } from "@zxing/browser";
import { Button } from "@/components/ui/button";

export function StocktakeCamera({ onScan, close }: { onScan: (code: string) => void; close: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const callback = useRef(onScan);
  const [error, setError] = useState("");
  useEffect(() => { callback.current = onScan; }, [onScan]);
  useEffect(() => {
    let active = true;
    let controls: IScannerControls | undefined;
    let last = "";
    let lastSeen = 0;
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Kamera tidak tersedia. Gunakan localhost atau HTTPS.");
      const { BrowserMultiFormatReader } = await import("@zxing/browser");
      if (!active || !video.current) return;
      const reader = new BrowserMultiFormatReader(undefined, { delayBetweenScanAttempts: 120, delayBetweenScanSuccess: 240 });
      controls = await reader.decodeFromConstraints({ video: { facingMode: { ideal: "environment" } } }, video.current, (result) => {
        if (!active) return;
        if (!result) {
          if (Date.now() - lastSeen > 900) last = "";
          return;
        }
        const code = result.getText().trim();
        lastSeen = Date.now();
        if (!code || code === last) return;
        last = code;
        callback.current(code);
      });
      if (!active) controls.stop();
    }
    start().catch((e) => { if (active) setError(e instanceof Error ? e.message : "Kamera tidak dapat dibuka."); });
    return () => { active = false; controls?.stop(); };
  }, []);
  return <div className="space-y-2 rounded-xl bg-slate-900 p-3 text-sm text-white">
    {error ? <p role="alert">{error}</p> : <video ref={video} muted playsInline className="mx-auto h-44 max-w-full rounded-lg" />}
    <div className="flex items-center justify-between gap-3">
      <span>Untuk kode yang sama, jauhkan barang selama 1 detik lalu scan lagi.</span>
      <Button variant="secondary" size="sm" onClick={close}>Tutup kamera</Button>
    </div>
  </div>;
}
