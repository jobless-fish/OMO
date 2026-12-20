// Shows the running app (8810) with ../omo-port/orbit-scene.js swapped in, at http://127.0.0.1:8811
// Read-only: everything except GET is refused, so nothing in the app can be changed from here.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const APP = 'http://127.0.0.1:8810';
const local = {
  '/orbit-scene.js': '../omo-port/orbit-scene.js',
  '/vendor/three.module.js': 'node_modules/three/build/three.module.js',
  '/vendor/three.core.js': 'node_modules/three/build/three.core.js',
};
createServer(async (request, response) => {
  if (request.method !== 'GET') return response.writeHead(405).end();
  const { pathname } = new URL(request.url, APP);
  try {
    if (local[pathname]) {
      const file = await readFile(new URL(local[pathname], import.meta.url));
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      return response.end(file);
    }
    const upstream = await fetch(APP + request.url);
    response.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') ?? 'text/plain' });
    response.end(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    response.writeHead(502).end(String(error));
  }
}).listen(8811, '127.0.0.1');
