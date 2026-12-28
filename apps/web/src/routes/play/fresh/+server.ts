import type { RequestHandler } from './$types';

/**
 * Stepping stone back to /play in a new browser process (see
 * lib/client/fresh-process.ts). Must stay without COOP / COEP: that difference
 * is what makes the browser switch. The fragment is /play's own query string.
 */
const PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#0b0e12"><style>html,body{background:#0b0e12;color-scheme:dark}</style><script>var q=location.hash.slice(1);location.replace("/play"+(q.charAt(0)==="?"?q:""))</script>`;

export const GET: RequestHandler = () =>
	new Response(PAGE, {
		headers: {
			'Content-Type': 'text/html; charset=utf-8',
			'Cache-Control': 'no-store',
			'Referrer-Policy': 'no-referrer',
		},
	});
