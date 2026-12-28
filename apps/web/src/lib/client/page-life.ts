/**
 * What the /play page was doing, kept where a killed page's successor can read
 * it. Safari ends a page process without telling it, and JavaScript cannot read
 * the process's memory: this record is what says when the page died, in which
 * phase, and what had happened to it (rotations, errors, an earlier crash).
 */
const LIFE_KEY = 'qtcaac.play.life.v1';
const HEARTBEAT_MS = 2000;

export type PageLife = {
	engine?: string;
	revision?: string;
	/** ms since the page started, at the last sign of life. */
	aliveMs: number;
	phase: string;
	phaseMs: number;
	heapInUseMb?: number | null;
	heapMaxMb?: number | null;
	view: string;
	rotations: number;
	resizes: number;
	errors: number;
	lastError?: string;
	/** The engine itself reported a crash (the page stayed). */
	crashed: boolean;
	/** How the page before this one ended. */
	previous: 'none' | 'closed' | 'crashed' | 'killed';
};

let life: PageLife | null = null;

const now = () => Math.round(performance.now());
const view = () =>
	`${window.innerWidth}x${window.innerHeight}@${devicePixelRatio || 1}`;

function save(): void {
	if (!life) return;
	life.aliveMs = now();
	try {
		sessionStorage.setItem(LIFE_KEY, JSON.stringify(life));
	} catch {
		/* private mode / quota */
	}
}

/** The record of the page before this one in the tab. */
export function readPreviousLife(): PageLife | null {
	try {
		const raw = sessionStorage.getItem(LIFE_KEY);
		return raw ? (JSON.parse(raw) as PageLife) : null;
	} catch {
		return null;
	}
}

export function startPageLife(previous: PageLife['previous']): () => void {
	life = {
		aliveMs: now(),
		phase: 'boot',
		phaseMs: now(),
		view: view(),
		rotations: 0,
		resizes: 0,
		errors: 0,
		crashed: false,
		previous,
	};
	save();
	let landscape = window.innerWidth > window.innerHeight;
	const onResize = () => {
		if (!life) return;
		life.resizes += 1;
		life.view = view();
		const next = window.innerWidth > window.innerHeight;
		if (next !== landscape) life.rotations += 1;
		landscape = next;
		save();
	};
	const onError = (event: ErrorEvent) => {
		// Resource errors (img, script) carry no message.
		if (!life || !event.message) return;
		life.errors += 1;
		life.lastError = event.message.slice(0, 200);
		save();
	};
	window.addEventListener('resize', onResize);
	window.addEventListener('error', onError);
	const timer = setInterval(save, HEARTBEAT_MS);
	return () => {
		clearInterval(timer);
		window.removeEventListener('resize', onResize);
		window.removeEventListener('error', onError);
		life = null;
	};
}

export function updatePageLife(
	patch: Partial<Omit<PageLife, 'aliveMs' | 'phaseMs'>>,
): void {
	if (!life) return;
	if (patch.phase && patch.phase !== life.phase) life.phaseMs = now();
	Object.assign(life, patch);
	save();
}

/** One line, for the report and for a pasted console. */
export function describeLife(l: PageLife): string {
	const s = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
	return [
		`engine=${l.engine ?? '?'}`,
		`alive=${s(l.aliveMs)}`,
		`phase=${l.phase} for ${s(Math.max(0, l.aliveMs - l.phaseMs))}`,
		`heap=${l.heapInUseMb ?? '?'}/${l.heapMaxMb ?? '?'}MB`,
		`view=${l.view}`,
		`rotations=${l.rotations}`,
		`resizes=${l.resizes}`,
		`errors=${l.errors}`,
		`crashed=${l.crashed}`,
		`before=${l.previous}`,
		...(l.lastError ? [`lastError=${l.lastError}`] : []),
	].join(' ');
}
