import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';

// The gateway owns the 600-second generation deadline. Leave time to persist
// and deliver its receipt before the caller classifies an outcome as unknown.
export const generationMs = 600_000;
export const receiptMs = generationMs + 60_000;

// Native fetch can time out waiting for headers before a long generation ends.
// Use the caller's deadline for the complete exchange, including the body.
export function generationFetch(url, options = {}) {
  if (options.method !== 'POST') return fetch(url, options);
  const target = new URL(url);
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(target, {
      method: 'POST', headers: options.headers, signal: options.signal, agent: false,
    }, incoming => {
      const status = incoming.statusCode;
      if (status >= 300 && status < 400) {
        incoming.destroy();
        reject(new Error('RPG_CONTROL_REDIRECT_REJECTED'));
        return;
      }
      const headers = new Headers();
      for (let i = 0; i < incoming.rawHeaders.length; i += 2)
        headers.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
      const empty = status === 204 || status === 205;
      if (empty) incoming.resume();
      resolve(new Response(empty ? null : Readable.toWeb(incoming), { status, headers }));
    });
    req.once('error', reject);
    req.end(options.body);
  });
}
