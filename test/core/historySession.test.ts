import { CURRENT_KEY, CurrentNote } from '../../src/core/comparison';
import { HistorySession, HistorySource } from '../../src/core/historySession';
import { RevisionCache } from '../../src/history/revisionCache';
import { RevisionRebuilder } from '../../src/history/revisionRebuilder';
import { PanelState } from '../../src/ui/panelView';
import { makeRevisions } from '../helpers/history';

const v1 = { title: '予定', body: '# 予定\n- 会議 15時\n' };
const v2 = { title: '予定', body: '# 予定\n- 会議 16時\n' };
const v3 = { title: '予定', body: '# 予定\n- 会議 16時\n- 資料を送る\n' };
const edited = { title: '予定', body: '# 予定\n- 会議 17時\n- 資料を送る\n', updatedTime: 9_000_000 };

interface Note {
	versions: { title: string; body: string }[];
	current: CurrentNote;
}

// A history source over notes held in memory, counting what the session asks for.
function fakeSource(notes: Record<string, Note>) {
	const calls = { invalidate: 0, beforeLoad: 0, loadNote: [] as string[] };
	const source: HistorySource = {
		loadNote: async noteId => {
			calls.loadNote.push(noteId);
			const found = notes[noteId];
			if (!found) throw new Error(`no note ${noteId}`);
			return found.current;
		},
		rebuilderFor: async noteId => new RevisionRebuilder(makeRevisions(notes[noteId].versions, noteId), new RevisionCache(1_000_000)),
		invalidate: () => {
			calls.invalidate++;
		},
		noHistoryState: async () => ({ kind: 'no-history', enabled: true, intervalMinutes: 10, ttlDays: 90 }),
		beforeLoad: async () => {
			calls.beforeLoad++;
		},
	};
	return { source, calls };
}

function sessionOver(notes: Record<string, Note>, options: { ignoreWhitespace?: () => boolean } = {}) {
	const { source, calls } = fakeSource(notes);
	const drawn: PanelState[] = [];
	const session = new HistorySession(source, async state => {
		drawn.push(state);
	}, options.ignoreWhitespace || (() => true));
	const last = () => drawn[drawn.length - 1];
	const result = () => {
		const state = last();
		if (state.kind !== 'result') throw new Error(`not a result: ${state.kind}`);
		return state;
	};
	return { session, drawn, last, result, calls };
}

// Revision keys of note "a" (three versions, edited after the last one).
const notes: Record<string, Note> = {
	a: { versions: [v1, v2, v3], current: edited },
	b: { versions: [v1, v2], current: { ...v2, updatedTime: 1 } },
	none: { versions: [], current: { ...v1, updatedTime: 1 } },
	single: { versions: [v1], current: { ...v1, updatedTime: 1 } },
};

function revisionKeys(state: Extract<PanelState, { kind: 'result' }>): string[] {
	return state.choices.filter(choice => choice.kind === 'revision').map(choice => choice.key);
}

describe('HistorySession: loading (F1)', () => {
	test('draws "loading", then the default comparison', async () => {
		const t = sessionOver(notes);
		await t.session.load('a');
		expect(t.drawn[0]).toEqual({ kind: 'loading' });
		const state = t.result();
		expect(state.toKey).toBe(CURRENT_KEY);
		expect(state.explanation).toBe('latest-vs-current');
		expect(t.session.noteId).toBe('a');
		expect(t.calls.beforeLoad).toBe(1);
	});

	test('a note equal to its latest revision: previous → latest', async () => {
		const t = sessionOver(notes);
		await t.session.load('b');
		expect(t.result().explanation).toBe('previous-vs-latest');
	});

	test('no history and nothing to compare', async () => {
		const t = sessionOver(notes);
		await t.session.load('none');
		expect(t.last().kind).toBe('no-history');
		await t.session.load('single');
		expect(t.last()).toEqual({ kind: 'nothing-to-compare' });
	});

	test('an error while loading is drawn as an error', async () => {
		const t = sessionOver(notes);
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
		await t.session.load('missing');
		expect(t.last()).toEqual({ kind: 'error', message: 'no note missing' });
		jest.restoreAllMocks();
	});

	test('reloadHistory forgets the loaded history first', async () => {
		const t = sessionOver(notes);
		await t.session.load('a');
		expect(t.calls.invalidate).toBe(0);
		await t.session.load('a', { reloadHistory: true });
		expect(t.calls.invalidate).toBe(1);
	});
});

describe('HistorySession: picking versions (F2, F6)', () => {
	test('select compares the picked versions', async () => {
		const t = sessionOver(notes);
		await t.session.load('a');
		const [r0, r1] = revisionKeys(t.result());
		await t.session.select(r1, r0);
		expect(t.result()).toMatchObject({ fromKey: r1, toKey: r0, explanation: null });
		expect(t.session.pickedSelection).toEqual({ fromKey: r1, toKey: r0 });
	});

	test('the default comparison is not a picked selection', async () => {
		const t = sessionOver(notes);
		await t.session.load('a');
		expect(t.session.pickedSelection).toBeNull();
	});

	test('step moves to the neighbouring pair', async () => {
		const t = sessionOver(notes);
		await t.session.load('a');
		const before = t.result();
		await t.session.step('older');
		const after = t.result();
		expect(after.toKey).toBe(before.fromKey);
		await t.session.step('newer');
		expect(t.result()).toMatchObject({ fromKey: before.fromKey, toKey: before.toKey });
	});

	test('reload keeps the picked versions', async () => {
		const t = sessionOver(notes);
		await t.session.load('a');
		const [r0, r1] = revisionKeys(t.result());
		await t.session.select(r1, r0);
		await t.session.reload();
		expect(t.calls.invalidate).toBe(1);
		expect(t.result()).toMatchObject({ fromKey: r1, toKey: r0, explanation: null });
	});

	test('opening the same note again after end keeps the picked versions; another note does not', async () => {
		const t = sessionOver(notes);
		await t.session.load('a');
		const [r0, r1] = revisionKeys(t.result());
		await t.session.select(r1, r0);
		t.session.end();
		expect(t.session.noteId).toBeNull();
		expect(t.session.pickedSelection).toBeNull();
		await t.session.load('a');
		expect(t.result()).toMatchObject({ fromKey: r1, toKey: r0 });
		await t.session.load('b');
		expect(t.result().explanation).toBe('previous-vs-latest');
	});

	test('select after end does nothing', async () => {
		const t = sessionOver(notes);
		await t.session.load('a');
		const [r0, r1] = revisionKeys(t.result());
		t.session.end();
		const count = t.drawn.length;
		await t.session.select(r1, r0);
		await t.session.step('older');
		expect(t.drawn).toHaveLength(count);
	});
});

describe('HistorySession: starting versions (F15, taken over from the editor view)', () => {
	test('a usable start selection is compared', async () => {
		const t = sessionOver(notes);
		await t.session.load('a');
		const [r0, r1] = revisionKeys(t.result());
		const other = sessionOver(notes);
		await other.session.load('a', { start: { fromKey: r0, toKey: r1 } });
		expect(other.result()).toMatchObject({ fromKey: r0, toKey: r1, explanation: null });
	});

	test('a start selection that does not exist falls back to the default comparison', async () => {
		const t = sessionOver(notes);
		await t.session.load('a', { start: { fromKey: 'gone', toKey: CURRENT_KEY } });
		expect(t.result().explanation).toBe('latest-vs-current');
	});
});

describe('HistorySession: results that are no longer wanted', () => {
	test('a slower earlier load does not overwrite a later one', async () => {
		const { source } = fakeSource(notes);
		let releaseA: () => void = () => undefined;
		const slow: HistorySource = {
			...source,
			loadNote: async noteId => {
				if (noteId === 'a') await new Promise<void>(resolve => { releaseA = resolve; });
				return source.loadNote(noteId);
			},
		};
		const drawn: PanelState[] = [];
		const session = new HistorySession(slow, async state => {
			drawn.push(state);
		}, () => true);
		const loadingA = session.load('a');
		await session.load('b');
		releaseA();
		await loadingA;
		const last = drawn[drawn.length - 1];
		expect(last.kind === 'result' && last.explanation).toBe('previous-vs-latest');
		expect(session.noteId).toBe('b');
	});

	test('end drops a load still running', async () => {
		const { source } = fakeSource(notes);
		let release: () => void = () => undefined;
		let entered: () => void = () => undefined;
		const loadStarted = new Promise<void>(resolve => { entered = resolve; });
		const slow: HistorySource = {
			...source,
			loadNote: async noteId => {
				const waiting = new Promise<void>(resolve => { release = resolve; });
				entered();
				await waiting;
				return source.loadNote(noteId);
			},
		};
		const drawn: PanelState[] = [];
		const session = new HistorySession(slow, async state => {
			drawn.push(state);
		}, () => true);
		const loading = session.load('a');
		await loadStarted;
		session.end();
		release();
		await loading;
		expect(drawn).toEqual([{ kind: 'loading' }]);
	});
});

describe('HistorySession: drawing again (F9, F14)', () => {
	const spaced: Record<string, Note> = {
		w: { versions: [{ title: 'T', body: 'a\n' }], current: { title: 'T', body: 'a  \n', updatedTime: 9_000_000 } },
	};

	test('recompute follows the whitespace option', async () => {
		let ignore = true;
		const t = sessionOver(spaced, { ignoreWhitespace: () => ignore });
		await t.session.load('w');
		expect(t.result().diff.body.added).toBe(0);
		ignore = false;
		await t.session.recompute();
		expect(t.result().diff.body.added).toBe(1);
	});

	test('redraw compares again, or draws the last state when nothing can be compared', async () => {
		const t = sessionOver(notes);
		await t.session.load('none');
		const count = t.drawn.length;
		await t.session.redraw();
		expect(t.drawn).toHaveLength(count + 1);
		expect(t.last().kind).toBe('no-history');
		expect(t.session.shownState).toBe(t.last());
	});

	test('redraw after end draws nothing', async () => {
		const t = sessionOver(notes);
		await t.session.load('a');
		t.session.end();
		const count = t.drawn.length;
		await t.session.redraw();
		expect(t.drawn).toHaveLength(count);
		expect(t.session.shownState).toBeNull();
	});
});
