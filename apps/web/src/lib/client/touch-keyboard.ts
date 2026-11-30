/**
 * Mobile keyboard diagnostics for Qt wasm text fields (observer only).
 *
 * The keyboard behaviour itself lives in the Qt fork (qtclient/Qt5):
 * QWasmInputContext sizes `.qt-window-input-element` to the focused field and
 * marks it `data-qt-text-field`; QWasmSuspendResumeControl focuses it during a
 * touch on that field (iOS raises the keyboard only on the gesture stack), so
 * taps and drags anywhere else never open the keyboard. Enter on a "next"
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
			: document.querySelector<HTMLInputElement>('.qt-window-input-element'));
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
				: active?.nodeName ?? null,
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
	input.addEventListener('focus', () => diag('ime.focus', imeSnapshot(input), { flush: true }));
	input.addEventListener('blur', () => diag('ime.blur', imeSnapshot(input), { flush: true }));
	input.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') diag('ime.enter', imeSnapshot(input));
	});
	new MutationObserver((records) => {
		for (const r of records) {
			if (r.attributeName === 'inputmode' || r.attributeName === 'enterkeyhint')
				diag(`ime.${r.attributeName}`, imeSnapshot(input));
		}
	}).observe(input, { attributes: true, attributeFilter: ['inputmode', 'enterkeyhint'] });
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
	const observeAll = () => {
		for (const input of document.querySelectorAll<HTMLInputElement>('.qt-window-input-element'))
			observeImeInput(input);
	};
	const onViewport = () => rateLimited('viewport', 500, () => diag('ime.viewport', imeSnapshot()));
	window.visualViewport?.addEventListener('resize', onViewport);
	const mo = new MutationObserver(observeAll);
	mo.observe(screen, { childList: true, subtree: true });
	observeAll();
	diag('ime.hooks installed', imeSnapshot());
	return () => {
		window.visualViewport?.removeEventListener('resize', onViewport);
		mo.disconnect();
	};
}
