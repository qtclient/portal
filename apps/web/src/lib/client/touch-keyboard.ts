/**
 * Mobile keyboard diagnostics for Qt wasm text fields (observer only).
 *
 * The keyboard behaviour itself lives in the Qt fork (qtclient/Qt5):
 * QWasmInputContext sizes `.qt-window-input-element` to the focused field and
 * marks it `data-qt-text-field`; QWasmSuspendResumeControl focuses it during a
 * touch on that field (iOS raises the keyboard only on the gesture stack), so
 * taps and drags anywhere else never open the keyboard. Closing is Qt's call:
 * QWasmWindow closes it on a tap outside the focused field. Enter on a "next"
 * field moves focus to the following one; the input stays `type=text`.
 *
 * This module only records `ime.*` breadcrumbs for /play diagnostics and keeps
 * the releasePointerCapture guard for engines built on older Qt kits.
 */

import { diag, diagWarn } from './play-diag';

function deepActiveElement(): Element | null {
	let active = document.activeElement;
	while (active?.shadowRoot?.activeElement)
		active = active.shadowRoot.activeElement;
	return active;
}

/** Qt's screen lives in an open shadow root under #qt-shadow-container. */
export function qtShadowRoots(): ShadowRoot[] {
	const roots: ShadowRoot[] = [];
	for (const host of document.querySelectorAll('#qt-shadow-container'))
		if (host.shadowRoot) roots.push(host.shadowRoot);
	return roots;
}

export function qtInputElements(): HTMLInputElement[] {
	return qtShadowRoots().flatMap((root) => [
		...root.querySelectorAll<HTMLInputElement>('.qt-window-input-element'),
	]);
}

function describe(node: EventTarget | null): string | null {
	if (!(node instanceof Element)) return null;
	return `${node.tagName.toLowerCase()}.${[...node.classList].slice(0, 3).join('.')}`;
}

function line(snap: Record<string, unknown>, ...keys: string[]): string {
	return keys.map((k) => `${k}=${JSON.stringify(snap[k])}`).join(' ');
}

/** Who moved focus: the first frames of the synchronous caller (JS or wasm). */
function callerStack(): string {
	return (new Error().stack ?? '').split('\n').slice(2, 8).join(' | ');
}

function keyboardShown(): boolean {
	const vv = window.visualViewport;
	return !!vv && window.innerHeight - vv.height * vv.scale > 120;
}

function imeSnapshot(input?: HTMLInputElement | null): Record<string, unknown> {
	const active = deepActiveElement();
	const vv = window.visualViewport;
	const el =
		input ??
		(active instanceof HTMLInputElement &&
		active.classList.contains('qt-window-input-element')
			? active
			: (qtInputElements()[0] ?? null));
	const box = el?.getBoundingClientRect();
	return {
		kb: keyboardShown(),
		inner: `${window.innerWidth}x${window.innerHeight}`,
		vv: vv
			? `${Math.round(vv.width)}x${Math.round(vv.height)}@${vv.scale.toFixed(2)}+${Math.round(vv.offsetTop)}`
			: null,
		active:
			active instanceof HTMLElement
				? `${active.tagName.toLowerCase()}.${[...active.classList].slice(0, 3).join('.')}`
				: (active?.nodeName ?? null),
		inputMode: el?.inputMode ?? null,
		field: el?.hasAttribute('data-qt-text-field') ?? false,
		enterKeyHint: el?.enterKeyHint || null,
		focused: !!(el && deepActiveElement() === el),
		box: box
			? `${Math.round(box.width)}x${Math.round(box.height)}@${Math.round(box.left)},${Math.round(box.top)}`
			: null,
	};
}

function rateLimited(key: string, minMs: number, fn: () => void): void {
	const g = globalThis as unknown as { __qtImeDiagAt?: Record<string, number> };
	const stamp = (g.__qtImeDiagAt ??= {});
	const now = performance.now();
	if ((stamp[key] ?? 0) + minMs > now) return;
	stamp[key] = now;
	fn();
}

const observedInputs = new WeakSet<HTMLInputElement>();

function observeImeInput(input: HTMLInputElement): void {
	if (observedInputs.has(input)) return;
	observedInputs.add(input);
	// Numbers in the message itself: Safari's console collapses the data
	// object to "Object" when logs are copied.
	input.addEventListener('focus', () => {
		const snap = imeSnapshot(input);
		diag(`ime.focus ${line(snap, 'kb', 'field', 'box')}`, snap, {
			flush: true,
		});
	});
	input.addEventListener('blur', (event) => {
		const snap = imeSnapshot(input);
		const to = describe(event.relatedTarget);
		diag(
			`ime.blur to=${to ?? '-'} scrollY=${Math.round(window.scrollY)} ${line(snap, 'vv', 'box')} by ${callerStack()}`,
			{ ...snap, to },
			{ flush: true },
		);
	});
	input.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') diag('ime.enter', imeSnapshot(input));
	});
	new MutationObserver((records) => {
		for (const r of records) {
			if (r.attributeName === 'inputmode' || r.attributeName === 'enterkeyhint')
				diag(`ime.${r.attributeName}`, imeSnapshot(input));
		}
	}).observe(input, {
		attributes: true,
		attributeFilter: ['inputmode', 'enterkeyhint'],
	});
}

export function installSafePointerCapture(): () => void {
	const proto = Element.prototype;
	const original = proto.releasePointerCapture;
	const marker = '__qtSafeReleasePointerCapture' as const;
	if ((proto as ElementPrototypeWithMarker)[marker]) return () => {};

	let swallows = 0;
	proto.releasePointerCapture = function (
		this: Element,
		pointerId: number,
	): void {
		try {
			if (
				typeof this.hasPointerCapture === 'function' &&
				!this.hasPointerCapture(pointerId)
			) {
				swallows += 1;
				if (swallows <= 8 || swallows % 25 === 0) {
					diag('pointerCapture.skip-unowned', {
						pointerId,
						swallows,
						...imeSnapshot(),
					});
				}
				return;
			}
			original.call(this, pointerId);
		} catch (error) {
			if (error instanceof DOMException && error.name === 'NotFoundError') {
				swallows += 1;
				diagWarn('pointerCapture.NotFoundError swallowed', {
					pointerId,
					swallows,
					...imeSnapshot(),
				});
				return;
			}
			throw error;
		}
	};
	(proto as ElementPrototypeWithMarker)[marker] = true;

	return () => {
		proto.releasePointerCapture = original;
		delete (proto as ElementPrototypeWithMarker)[marker];
	};
}

type ElementPrototypeWithMarker = typeof Element.prototype & {
	__qtSafeReleasePointerCapture?: boolean;
};

export function installTouchKeyboardPriming(screen: HTMLElement): () => void {
	// The inputs live in Qt's shadow root: observe it as well as the screen
	// (where the shadow host appears).
	const observedRoots = new WeakSet<ShadowRoot>();
	const mo = new MutationObserver(() => observeAll());
	function observeAll(): void {
		for (const root of qtShadowRoots()) {
			if (observedRoots.has(root)) continue;
			observedRoots.add(root);
			mo.observe(root, { childList: true, subtree: true });
		}
		for (const input of qtInputElements()) observeImeInput(input);
	}
	const onViewport = () =>
		rateLimited('viewport', 500, () => diag('ime.viewport', imeSnapshot()));
	window.visualViewport?.addEventListener('resize', onViewport);
	mo.observe(screen, { childList: true, subtree: true });
	observeAll();
	diag('ime.hooks installed', imeSnapshot());
	return () => {
		window.visualViewport?.removeEventListener('resize', onViewport);
		mo.disconnect();
	};
}
