import { describe, expect, test } from 'bun:test';

import { markEngineRan, takeFreshProcessUrl } from './fresh-process.js';

function memoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear: () => map.clear(),
		getItem: (k) => map.get(k) ?? null,
		key: (i) => [...map.keys()][i] ?? null,
		removeItem: (k) => void map.delete(k),
		setItem: (k, v) => void map.set(k, v),
	};
}

describe('fresh process', () => {
	test('a first visit boots in place', () => {
		expect(takeFreshProcessUrl('', memoryStorage())).toBeNull();
	});

	test('after an engine ran, the page leaves once and then boots', () => {
		const s = memoryStorage();
		markEngineRan(s);
		expect(takeFreshProcessUrl('', s)).toBe('/play/fresh#');
		expect(takeFreshProcessUrl('', s)).toBeNull();
	});

	test('the query travels in the fragment, never to the server', () => {
		const s = memoryStorage();
		markEngineRan(s);
		const url = new URL(
			takeFreshProcessUrl('?character=A%20B&x=1', s)!,
			'https://example.com',
		);
		expect(url.search).toBe('');
		expect(url.hash).toBe('#?character=A%20B&x=1');
	});

	test('storage that cannot forget the mark never loops', () => {
		const s = memoryStorage();
		markEngineRan(s);
		s.removeItem = () => undefined;
		expect(takeFreshProcessUrl('', s)).toBeNull();
	});
});
