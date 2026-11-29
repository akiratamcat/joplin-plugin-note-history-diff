import { ComparisonSide, CurrentNote, diffVersions, listVersionChoices, neighbourPair, planDefaultComparison, sideForKey, sideKey, VersionChoice } from './comparison';
import { RebuildError, RevisionRebuilder } from '../history/revisionRebuilder';
import { ComparisonExplanation, PanelState } from '../ui/panelView';

// The history diff of one note as shown in one place (the main window's
// editor view, or the dialog of another window; spec section 5, F15).
// Keeps the rebuilt versions so that picking other versions (F2) only
// recomputes the diff (spec section 5, step 3). Knows nothing about Joplin:
// the note, the history and the drawing come from outside.

export interface HistorySource {
	loadNote(noteId: string): Promise<CurrentNote>;
	rebuilderFor(noteId: string): Promise<RevisionRebuilder>;
	// Revisions may have changed (sync, retention): forget what was loaded.
	invalidate(): void;
	// What to show for a note without history (Joplin's history settings).
	noHistoryState(): Promise<PanelState>;
	// Called before each load, e.g. to read the date and time formats again.
	beforeLoad?(): Promise<void>;
}

export interface Selection {
	fromKey: string;
	toKey: string;
}

export interface LoadOptions {
	reloadHistory?: boolean;
	// Versions to start with, when they can be compared (F15: taken over
	// from the editor view). Otherwise the default comparison (F1).
	start?: Selection | null;
}

interface Loaded extends Selection {
	noteId: string;
	rebuilder: RevisionRebuilder;
	current: CurrentNote;
	choices: VersionChoice[];
	explanation: ComparisonExplanation;
}

export type Render = (state: PanelState) => Promise<void>;

function errorMessage(error: any): string {
	return String(error && error.message ? error.message : error);
}

export class HistorySession {
	// The note whose history is shown, or null when none is.
	private shownNoteId: string | null = null;
	private loaded: Loaded | null = null;
	private lastState: PanelState | null = null;
	// Each load or recompute takes a number; a result that is no longer the
	// newest is dropped.
	private generation = 0;

	public constructor(
		private readonly source: HistorySource,
		private readonly render: Render,
		private readonly ignoreWhitespace: () => boolean,
	) {}

	public get noteId(): string | null {
		return this.shownNoteId;
	}

	// The state drawn last, kept for drawing it again (a setting changed).
	public get shownState(): PanelState | null {
		return this.lastState;
	}

	// The versions the user picked for the note shown, or null when the
	// default comparison (F1) is shown or nothing is loaded.
	public get pickedSelection(): Selection | null {
		const loaded = this.loaded;
		if (!loaded || loaded.noteId !== this.shownNoteId || loaded.explanation !== null) return null;
		return { fromKey: loaded.fromKey, toKey: loaded.toKey };
	}

	// Shows the history of a note. Loading the note loaded last again (a
	// reload, or opening it again after closing) keeps the versions the user
	// picked, when they still exist.
	public async load(noteId: string, options: LoadOptions = {}): Promise<void> {
		const mine = ++this.generation;
		const previous = this.loaded;
		const start = options.start
			? options.start
			: previous && previous.noteId === noteId && previous.explanation === null
				? { fromKey: previous.fromKey, toKey: previous.toKey } : null;
		this.shownNoteId = noteId;
		this.loaded = null;
		if (options.reloadHistory) this.source.invalidate();
		await this.draw({ kind: 'loading' });
		let state: PanelState;
		try {
			if (this.source.beforeLoad) await this.source.beforeLoad();
			const result = await this.compute(noteId, start);
			if (mine === this.generation) this.loaded = result.loaded;
			state = result.state;
		} catch (error) {
			console.error('Note History Diff: could not compute the diff', error);
			state = { kind: 'error', message: errorMessage(error) };
		}
		if (mine === this.generation) await this.draw(state);
	}

	// Loads the note shown again ("Refresh").
	public async reload(): Promise<void> {
		if (this.shownNoteId) await this.load(this.shownNoteId, { reloadHistory: true });
	}

	// F2: the user picked other versions.
	public async select(fromKey: string, toKey: string): Promise<void> {
		const loaded = this.current();
		if (!loaded) return;
		loaded.fromKey = fromKey;
		loaded.toKey = toKey;
		loaded.explanation = null;
		await this.recompute();
	}

	// F6: steps to the neighbouring pair of versions.
	public async step(direction: 'older' | 'newer'): Promise<void> {
		const loaded = this.current();
		if (!loaded) return;
		const pair = neighbourPair(loaded.choices, loaded.fromKey, loaded.toKey, direction);
		if (pair) await this.select(pair.fromKey, pair.toKey);
	}

	// Compares the selected versions again (the whitespace option changed).
	public async recompute(): Promise<void> {
		const loaded = this.current();
		if (!loaded) return;
		const mine = ++this.generation;
		let state: PanelState;
		try {
			state = this.compare(loaded);
		} catch (error) {
			console.error('Note History Diff: could not compute the diff', error);
			state = { kind: 'error', message: errorMessage(error) };
		}
		if (mine === this.generation) await this.draw(state);
	}

	// Draws the screen again after a display setting changed.
	public async redraw(): Promise<void> {
		if (this.current()) await this.recompute();
		else if (this.lastState && this.shownNoteId) await this.draw(this.lastState);
	}

	// Stops showing the history; a diff still being computed is dropped. The
	// versions picked are kept for opening the same note again.
	public end(): void {
		this.shownNoteId = null;
		this.lastState = null;
		this.generation++;
	}

	private current(): Loaded | null {
		return this.loaded && this.loaded.noteId === this.shownNoteId ? this.loaded : null;
	}

	private async draw(state: PanelState): Promise<void> {
		this.lastState = state;
		await this.render(state);
	}

	private result(loaded: Loaded, from: ComparisonSide, to: ComparisonSide): PanelState {
		return {
			kind: 'result',
			choices: loaded.choices,
			fromKey: loaded.fromKey,
			toKey: loaded.toKey,
			diff: diffVersions(from.version, to.version, { ignoreWhitespace: this.ignoreWhitespace() }),
			explanation: loaded.explanation,
		};
	}

	// Compares the versions the session has selected.
	private compare(loaded: Loaded): PanelState {
		try {
			const from = sideForKey(loaded.rebuilder, loaded.current, loaded.fromKey);
			const to = sideForKey(loaded.rebuilder, loaded.current, loaded.toKey);
			if (!from || !to) return { kind: 'error', message: 'The selected version no longer exists.' };
			return this.result(loaded, from, to);
		} catch (error) {
			if (error instanceof RebuildError) return { kind: 'rebuild-failed', reason: error.reason };
			throw error;
		}
	}

	private async compute(noteId: string, start: Selection | null): Promise<{ state: PanelState; loaded: Loaded | null }> {
		const current = await this.source.loadNote(noteId);
		const rebuilder = await this.source.rebuilderFor(noteId);
		const plan = planDefaultComparison(rebuilder, current);
		switch (plan.kind) {
		case 'no-history':
			return { state: await this.source.noHistoryState(), loaded: null };
		case 'nothing-to-compare':
			return { state: { kind: 'nothing-to-compare' }, loaded: null };
		case 'rebuild-failed':
			return { state: { kind: 'rebuild-failed', reason: plan.error.reason }, loaded: null };
		case 'compare': {
			const choices = listVersionChoices(rebuilder, current);
			const usable = (key: string) => choices.some(choice => choice.key === key && choice.bodyLength !== null);
			const kept = !!start && usable(start.fromKey) && usable(start.toKey);
			const loaded: Loaded = {
				noteId,
				rebuilder,
				current,
				choices,
				fromKey: kept && start ? start.fromKey : sideKey(plan.from),
				toKey: kept && start ? start.toKey : sideKey(plan.to),
				explanation: kept ? null : plan.to.kind === 'revision' ? 'previous-vs-latest' : 'latest-vs-current',
			};
			return { state: kept ? this.compare(loaded) : this.result(loaded, plan.from, plan.to), loaded };
		}
		}
	}
}
