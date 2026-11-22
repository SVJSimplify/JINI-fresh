import { Room, type Env } from './room';

export { Room };

const ROOM_PATH = /^\/room\/([0-9a-f]{32})$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') return new Response('ok');
    const m = ROOM_PATH.exec(url.pathname);
    if (!m || request.method !== 'GET') return new Response('not found', { status: 404 });
    const room = m[1] as string;
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
  }
} satisfies ExportedHandler<Env>;
