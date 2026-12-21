'use client';
import { useEffect, useRef, useState } from 'react';
import { Camera, Upload, X } from 'lucide-react';
import { importQr, qrDetector } from '../lib/qr-capture.ts';

export function QrCapture({
  onCapture,
  disabled,
}: {
  onCapture: (text: string) => void;
  disabled: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    epoch = useRef({ value: 0 }),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [active, setActive] = useState(false),
    [message, setMessage] = useState(
      'Images are decoded on this device. Camera access starts only when you choose it.',
    );
  function stop() {
    epoch.current.value++;
    if (timer.current) clearTimeout(timer.current);
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setActive(false);
  }
  useEffect(() => {
    const lifecycle = epoch.current;
    const close = () => {
      if (document.hidden || !navigator.onLine) stop();
    };
    document.addEventListener('visibilitychange', close);
    window.addEventListener('offline', close);
    return () => {
      document.removeEventListener('visibilitychange', close);
      window.removeEventListener('offline', close);
      lifecycle.value++;
      if (timer.current) clearTimeout(timer.current);
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);
  async function camera() {
    stop();
    const attempt = epoch.current.value;
    setActive(true);
    setMessage('Starting camera…');
    try {
      const detector = await qrDetector();
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
        throw new Error(
          'Camera needs a supported browser on localhost or HTTPS. Paste QR text instead.',
        );
      if (attempt !== epoch.current.value) return;
      const acquired = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      if (attempt !== epoch.current.value) {
        acquired.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = acquired;
      if (!video.current) {
        stop();
        return;
      }
      video.current.srcObject = acquired;
      await video.current.play();
      if (attempt !== epoch.current.value) return;
      setMessage('Point at one QR code. The camera stops after capture or two minutes.');
      const deadline = performance.now() + 120000;
      async function detect() {
        if (attempt !== epoch.current.value || !video.current) return;
        if (performance.now() >= deadline) {
          stop();
          setMessage('Camera timed out. Start it again or paste QR text.');
          return;
        }
        try {
          const values = await detector.detect(video.current);
          if (attempt !== epoch.current.value) return;
          if (values.length > 1) {
            setMessage('Several QR codes found. Show only one.');
          }
          if (values.length === 1) {
            stop();
            if (values[0].rawValue.length > 1024) setMessage('The QR payload is too large.');
            else {
              onCapture(values[0].rawValue);
              setMessage('QR captured. Assess it before reviewing routes.');
            }
            return;
          }
          timer.current = setTimeout(() => void detect(), 250);
        } catch {
          if (attempt !== epoch.current.value) return;
          stop();
          setMessage('Camera decoding failed. Paste QR text or import a text file.');
        }
      }
      void detect();
    } catch (error) {
      if (attempt !== epoch.current.value) return;
      stop();
      const name = (error as { name?: string }).name;
      setMessage(
        name === 'NotAllowedError'
          ? 'Camera permission was denied. You can paste QR text or import a file.'
          : name === 'NotFoundError'
            ? 'No camera was found. Paste QR text or import a file.'
            : error instanceof Error
              ? error.message
              : 'Camera unavailable. Paste QR text instead.',
      );
    }
  }
  async function file(file: File) {
    stop();
    const attempt = epoch.current.value;
    setActive(true);
    try {
      const text = await importQr(file);
      if (attempt === epoch.current.value) {
        onCapture(text);
        setMessage('QR imported. Assess it before reviewing routes.');
      }
    } catch (error) {
      if (attempt === epoch.current.value)
        setMessage(error instanceof Error ? error.message : 'Import failed.');
    } finally {
      if (attempt === epoch.current.value) setActive(false);
    }
  }
  return (
    <div className="qr-capture">
      <div className="qr-input-actions">
        <button
          type="button"
          className="button secondary"
          disabled={disabled || active}
          onClick={() => void camera()}
        >
          <Camera size={17} /> Use camera
        </button>
        <label className={`button secondary ${disabled || active ? 'is-disabled' : ''}`}>
          <Upload size={17} /> Import QR
          <input
            className="file-input"
            aria-label="Import QR text or image"
            type="file"
            accept=".txt,text/plain,image/png,image/jpeg"
            disabled={disabled || active}
            onChange={(event) => {
              const selected = event.target.files?.[0];
              event.target.value = '';
              if (selected) void file(selected);
            }}
          />
        </label>
        {active && (
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              stop();
              setMessage('Capture stopped.');
            }}
          >
            <X size={17} /> Stop
          </button>
        )}
      </div>
      <video
        ref={video}
        className="qr-video"
        hidden={!active}
        playsInline
        muted
        aria-label="QR camera preview"
      />
      <p className="qr-hint" role="status">
        {message}
      </p>
    </div>
  );
}
