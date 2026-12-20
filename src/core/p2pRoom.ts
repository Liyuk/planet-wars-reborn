export interface RoomMapConfig {
  preset: string;
  seed: number;
  hazardMode: string;
}

export interface RoomSessionDescription {
  type: 'offer' | 'answer';
  sdp: string;
}

export interface SignalingRoom {
  code: string;
  offer: { type: 'offer'; sdp: string };
  mapConfig: RoomMapConfig;
  hostName: string;
  createdAt: number;
  answer?: { type: 'answer'; sdp: string };
  guestName?: string;
}

const ROOM_RE = /#room=([A-Za-z0-9]{6})(?![A-Za-z0-9])/;

export function parseRoomHash(hash: string): string | null {
  if (typeof hash !== 'string' || !hash) return null;
  const match = hash.match(ROOM_RE);
  return match ? match[1].toUpperCase() : null;
}

export function roomHash(code: string): string {
  return `#room=${code.toUpperCase()}`;
}

function workerBaseUrl(): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return (env?.VITE_WORKER_API_URL ?? '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function apiUrl(path: string): string {
  const base = workerBaseUrl();
  return `${base}${path}`;
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body && typeof body.error === 'string' && body.error) return body.error;
  } catch {
    // Ignore non-JSON errors.
  }
  return `${fallback} (${res.status})`;
}

export function isRoomSignalingConfigured(): boolean {
  return workerBaseUrl().length > 0;
}

export async function publishRoomOffer(input: {
  offer: RTCSessionDescriptionInit;
  mapConfig: RoomMapConfig;
  hostName: string;
}): Promise<string> {
  if (!input.offer.sdp) throw new Error('Offer SDP is empty.');
  const res = await fetch(apiUrl('/api/room'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      offer: { type: 'offer', sdp: input.offer.sdp },
      mapConfig: input.mapConfig,
      hostName: input.hostName,
    }),
  });
  if (!res.ok) throw new Error(await readError(res, 'Could not create room'));
  const data = (await res.json()) as { code?: string };
  if (!data.code || !/^[A-Za-z0-9]{6}$/.test(data.code)) throw new Error('Room code missing.');
  return data.code.toUpperCase();
}

export async function loadSignalingRoom(code: string): Promise<SignalingRoom> {
  const clean = code.toUpperCase();
  const res = await fetch(apiUrl(`/api/room/${clean}`), { cache: 'no-store' });
  if (!res.ok) throw new Error(await readError(res, 'Room not found'));
  const room = (await res.json()) as SignalingRoom;
  if (!room || typeof room !== 'object' || !room.offer?.sdp) throw new Error('Room payload is invalid.');
  return room;
}

export async function publishRoomAnswer(
  code: string,
  answer: RTCSessionDescriptionInit,
  guestName: string
): Promise<void> {
  if (!answer.sdp) throw new Error('Answer SDP is empty.');
  const clean = code.toUpperCase();
  const res = await fetch(apiUrl(`/api/room/${clean}/answer`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      answer: { type: 'answer', sdp: answer.sdp },
      guestName,
    }),
  });
  if (!res.ok) throw new Error(await readError(res, 'Could not join room'));
}

export function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 4000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      if (pc.iceGatheringState !== 'complete') return;
      window.clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', done);
      resolve();
    };
    const timer = window.setTimeout(() => {
      pc.removeEventListener('icegatheringstatechange', done);
      resolve();
    }, timeoutMs);
    pc.addEventListener('icegatheringstatechange', done);
  });
}

export const ROOM_ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
