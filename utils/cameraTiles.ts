/**
 * Which stores have a drive-thru camera tile.
 * This file is imported by the browser. It has ids and labels only —
 * never the upstream host. A second camera is another entry here.
 * The server refuses any id that is not in this list.
 */

export interface CameraTile {
  id: string;
  storeId: string;
  name: string;
}

export const CAMERA_TILES: CameraTile[] = [
  {
    id: 'little-elm-entry',
    storeId: 'store-elm',
    name: 'Little Elm Drive-Thru',
  },
];

const CAMERA_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;

export function roleCanViewCamera(role: string | null | undefined): boolean {
  return role === 'MANAGER' || role === 'ADMIN';
}

export function cameraTilesForStore(storeId: string): CameraTile[] {
  return CAMERA_TILES.filter(camera => camera.storeId === storeId);
}

export function cameraTileById(id: string | null | undefined): CameraTile | null {
  const clean = (id || '').trim();
  if (!CAMERA_ID_RE.test(clean)) return null;
  return CAMERA_TILES.find(camera => camera.id === clean) || null;
}
