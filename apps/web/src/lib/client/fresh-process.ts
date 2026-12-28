/**
 * One engine per browser process.
 *
 * Launcher → game, a reload and the Reload button after a crash all stay in the
 * tab's process, so what the previous engine left behind (its heap, compiled
 * wasm, a crashed instance) counts against the next one. iOS Safari ends a page
 * process at 2 GB; the game alone needs about 1.4 GB.
 *
 * /play is cross-origin isolated and /play/fresh is not: going through it makes
 * the browser switch processes both ways. sessionStorage belongs to the tab and
 * survives, so the launcher's handoff does too.
 */
const ENGINE_RAN_KEY = 'qtcaac.play.engineRan';

/** An engine is about to load into this page's process. */
export function markEngineRan(storage: Storage = sessionStorage): void {
	try {
		storage.setItem(ENGINE_RAN_KEY, '1');
	} catch {
		/* without storage /play boots in place, as before */
	}
}

/**
 * The address to leave for when this process already ran an engine, else null.
 * Forgets the mark first, so a browser that does not switch still boots.
 */
export function takeFreshProcessUrl(
	search: string,
	storage: Storage = sessionStorage,
): string | null {
	try {
		if (storage.getItem(ENGINE_RAN_KEY) !== '1') return null;
		storage.removeItem(ENGINE_RAN_KEY);
		if (storage.getItem(ENGINE_RAN_KEY) !== null) return null;
	} catch {
		return null;
	}
	// In the fragment: the query may carry a login and must not reach the server again.
	return `/play/fresh#${search}`;
}
