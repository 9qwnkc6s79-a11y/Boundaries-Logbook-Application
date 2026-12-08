/**
 * Dev-only render of the drive-thru tile (`npm run dev` then `/?cameraTile=1`).
 * Uses a local JPEG at /camera-preview-sample.jpg when one is present.
 * Not included in the production bundle (imported only when import.meta.env.DEV).
 */
import React from 'react';
import { UserRole, type User } from '../types';
import CameraSection from './CameraFeed';

const SAMPLE = '/camera-preview-sample.jpg';

function installPreviewFetch() {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method || 'GET').toUpperCase();
    if (url.includes('/api/camera') && method === 'GET' && url.includes('mode=snapshot')) {
      const image = await real(SAMPLE);
      if (!image.ok) {
        return new Response(JSON.stringify({ error: 'camera offline' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(await image.blob(), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }
    if (url.includes('/api/camera') && method === 'GET' && url.includes('mode=stream')) {
      const image = await real(SAMPLE);
      if (!image.ok) {
        return new Response(JSON.stringify({ error: 'camera offline' }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const bytes = new Uint8Array(await image.arrayBuffer());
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
  expiresAt: Date.now() + 60 * 60 * 1000,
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
      <div className="max-w-xl mx-auto">
        <CameraSection currentStoreId="store-elm" currentUser={previewUser} />
      </div>
    </div>
  );
}
