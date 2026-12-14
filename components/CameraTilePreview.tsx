/**
 * Dev-only render of the drive-thru tile (`npm run dev` then `/?cameraTile=1`).
 * Uses a local JPEG at /camera-preview-sample.jpg when one is present.
 * Not included in the production bundle (imported only when import.meta.env.DEV).
 */
import React from 'react';
import { UserRole, type User } from '../types';
import CameraSection from './CameraFeed';

const SAMPLE = '/camera-preview-sample.jpg';

const PREVIEW_CAMERAS = [
  { id: 'little-elm-entry', name: 'Little Elm Drive-Thru', storeId: 'store-elm' },
  { id: 'little-elm-handoff', name: 'Little Elm Handoff Window', storeId: 'store-elm' },
];

function previewLabel(url: string): string {
  try {
    const id = new URL(url, window.location.origin).searchParams.get('id') || '';
    return PREVIEW_CAMERAS.find(camera => camera.id === id)?.name || 'Store camera';
  } catch {
    return 'Store camera';
  }
}

function placeholderJpeg(label: string): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('canvas unavailable'));
  ctx.fillStyle = '#0F2B3C';
  ctx.fillRect(0, 0, 960, 540);
  ctx.fillStyle = '#16384c';
  ctx.fillRect(36, 36, 888, 468);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 40px sans-serif';
  ctx.fillText(label, 72, 270);
  ctx.fillStyle = '#9ca3af';
  ctx.font = '24px sans-serif';
  ctx.fillText('Snapshot', 72, 320);
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('jpeg unavailable'))), 'image/jpeg', 0.85);
  });
}

async function previewJpeg(url: string, real: typeof fetch): Promise<Blob | null> {
  try {
    const image = await real(SAMPLE);
    const type = (image.headers.get('content-type') || '').toLowerCase();
    // Vite serves index.html for a missing public file, so a 200 is not enough.
    if (image.ok && type.includes('image/')) return await image.blob();
  } catch {
    /* draw a stand-in below */
  }
  try {
    return await placeholderJpeg(previewLabel(url));
  } catch {
    return null;
  }
}

function installPreviewFetch() {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method || 'GET').toUpperCase();
    if (url.includes('/api/camera') && method === 'GET' && url.includes('mode=list')) {
      return new Response(JSON.stringify({ cameras: PREVIEW_CAMERAS }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/api/camera') && method === 'GET' && url.includes('mode=snapshot')) {
      const blob = await previewJpeg(url, real);
      if (!blob) {
        return new Response(JSON.stringify({ error: 'camera offline' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(blob, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }
    if (url.includes('/api/camera') && method === 'GET' && url.includes('mode=stream')) {
      const blob = await previewJpeg(url, real);
      if (!blob) {
        return new Response(JSON.stringify({ error: 'camera offline' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const head = new TextEncoder().encode('--myboundary\r\nContent-Type: image/jpeg\r\n\r\n');
      const tail = new TextEncoder().encode('\r\n');
      const frame = new Uint8Array(head.length + bytes.length + tail.length);
      frame.set(head, 0);
      frame.set(bytes, head.length);
      frame.set(tail, head.length + bytes.length);
      let timer = 0;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = () => {
            try { controller.enqueue(frame); } catch { /* consumer closed */ }
          };
          send();
          timer = window.setInterval(send, 400);
        },
        cancel() {
          window.clearInterval(timer);
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'multipart/x-mixed-replace; boundary=myboundary' },
      });
    }
    return real(input, init);
  };
}

installPreviewFetch();
localStorage.setItem('boundaries_camera_session', JSON.stringify({
  token: 'preview.token',
  expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
  email: 'preview@boundariescoffee.com',
}));

const previewUser: User = {
  id: 'preview-manager',
  name: 'Preview Manager',
  email: 'preview@boundariescoffee.com',
  role: UserRole.MANAGER,
  storeId: 'store-elm',
};

export function CameraTilePreview() {
  return (
    <div className="min-h-screen bg-neutral-100 p-4 md:p-8">
      <div className="max-w-5xl mx-auto">
        <CameraSection currentStoreId="store-elm" currentUser={previewUser} />
      </div>
    </div>
  );
}
