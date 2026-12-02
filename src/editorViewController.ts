import joplin from 'api';
import { Selection } from './core/historySession';
import { DisplayMode, PanelState, renderPanel } from './ui/panelView';
import { globalSetting, ViewContext } from './viewContext';

// Shows the note history diff in the main window's editor area (where the
// note editor is), like Joplin's own "Note history" view, using the editor
// plugin API. Notes open in other windows get a dialog instead
// (dialogController.ts, F15).
//
// Joplin re-runs the editor activation check only when the note changes (or a
// note lock / the set of editor views changes), never on demand for the same
// note, and `showEditorPlugin` can only show an editor that is already active
// (confirmed in v0.3.0). So the view answers "active" for every note and
// stays hidden until the user asks for the history; "Close" and leaving the
// note switch back to the normal editor.
//
// The view is always shown and hidden by its id: `showEditorPlugin` with the
// view's handle and true or false. Without an id, `showEditorPlugin` shows the
// first active editor view, and `toggleEditorPlugin` hides the shown view and
// shows the next active one, so with another plugin that keeps an editor view
// active (as this one does), its view could show instead of the history, or
// instead of the normal editor after "Close" (1.2.1). Either way the command
// looks only at the views of the focused window.

const VIEW_ID = 'historyDiffView';
// An opening of the view this soon after a note change is Joplin re-opening it by itself.
const AUTO_REOPEN_WINDOW_MS = 2000;
// At startup Joplin re-opens a view that was left open; it remembers that in the
// setting below. The first opening is not always that, though: Joplin does not
// send updates to a hidden view, so the user's first "toggle editor" press is
// also a first update (v0.3.2 test). So the setting, read before Joplin shows
// anything, tells the two apart. Only if it cannot be read, a first opening
// this soon after setup counts as automatic (v0.3.3 rule).
const SHOWN_EDITOR_VIEWS_SETTING = 'plugins.shownEditorViewIds';
const STARTUP_REOPEN_WINDOW_MS = 5000;

// Whether Joplin's list of shown editor views includes this view. null: unknown.
function viewRememberedAsShown(shownIds: any): boolean | null {
	return Array.isArray(shownIds) ? shownIds.some(id => String(id).includes(VIEW_ID)) : null;
}

function wait(ms: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, ms));
}

// Joplin creates one editor view per window that has a note editor: the main
// window's first, with a handle ending in "-default" (Joplin's
// `defaultWindowId`), then one for each note opened in its own window. Only
// the main window's view is used (spec section 5); the others answer "not
// active", so Joplin's "toggle editor" button does not show there. v0.3.7
// kept a single handle, and a second window overwrote it (the main window
// then stayed on "loading").
const MAIN_WINDOW_HANDLE_SUFFIX = `-${VIEW_ID}-default`;

function isMainWindowHandle(handle: string): boolean {
	return handle.endsWith(MAIN_WINDOW_HANDLE_SUFFIX);
}

export interface EditorView {
	// Shows the history of the note in the main window's editor view. False
	// when the request may come from another window: the note is not the main
	// window's, the main window's view could not be shown (another window
	// showing the same note has the focus), or the view already shows the
	// history (the windows cannot be told apart).
	show(noteId: string): Promise<boolean>;
	// The versions the user picked for this note in the editor view, if any.
	pickedSelectionFor(noteId: string): Selection | null;
	// Draws the screen again after a display setting changed (F14).
	redraw(): Promise<void>;
}

export async function registerEditorView(context: ViewContext): Promise<EditorView> {
	// Was the view left open when Joplin was last closed? null: unknown.
	const reopenExpected = viewRememberedAsShown(await globalSetting(SHOWN_EDITOR_VIEWS_SETTING));

	// The main window's view.
	let viewHandle: string | null = null;
	// The note shown in the main window, from the activation checks.
	let windowNoteId: string | null = null;
	// The note whose history the view shows, or null when it shows none. Set
	// before the view is shown, so that the view's own "shown" message does
	// not start a second load.
	let historyNoteId: string | null = null;
	// The layout shown now (F14: the history diff may open with a fixed layout).
	let displayMode: DisplayMode = context.lastUsedMode;
	// Joplin remembers that the view was open and re-opens it by itself after
	// a note change or a restart (v0.3.1 test). Those openings must not be
	// mistaken for the user pressing Joplin's "toggle editor" button.
	let lastNoteChangeAt = 0;
	// Whether the view was shown, or remembered as shown, when the note last
	// changed. Only then does Joplin re-open it by itself (v0.3.5 / v0.3.6 tests).
	let shownAtNoteChange = false;
	let firstShownSeen = false;
	let closing = false;
	let setupAt = 0;
	// How the view is opened and closed, for the developer console. Joplin's
	// editor view behaviour took many rounds to get right (docs/prototype.md).
	const note = (line: string) => {
		console.debug(`Note History Diff: ${line}`);
	};

	const draw = async (state: PanelState) => {
		if (!viewHandle) return;
		await joplin.views.editors.setHtml(viewHandle, renderPanel(state, context.strings, context.renderOptions(displayMode, false)));
	};
	const session = context.newSession(draw);

	const isVisible = async () => {
		if (!viewHandle) return false;
		try {
			return await joplin.views.editors.isVisible(viewHandle);
		} catch (error) {
			return false;
		}
	};

	// Switches back to the normal editor. Returns false if the view is still shown.
	// `showEditorPlugin` looks for the view among the focused window's views;
	// every caller follows an action in the main window (Close, a note change,
	// Joplin re-opening the view).
	const close = async (why: string): Promise<boolean> => {
		note(`close (${why})`);
		historyNoteId = null;
		session.end(); // drop any diff still being computed
		if (!viewHandle || !(await isVisible())) return true;
		// Leave something readable behind in case switching back does not happen.
		await draw({ kind: 'loading' });
		closing = true;
		try {
			for (let attempt = 1; attempt <= 2; attempt++) {
				await joplin.commands.execute('showEditorPlugin', viewHandle, false);
				await wait(300);
				const stillVisible = await isVisible();
				note(`after hiding the view (attempt ${attempt}): visible=${stillVisible}`);
				if (!stillVisible) return true;
			}
			return false;
		} finally {
			closing = false;
		}
	};

	// Opening the history diff of a note: F14 may fix the layout it opens with.
	const startHistory = (noteId: string) => {
		historyNoteId = noteId;
		displayMode = context.modeToOpenWith();
	};

	const showHistory = async (noteId: string) => {
		startHistory(noteId);
		await session.load(noteId);
	};

	// An opening that looks automatic: switch back, or if that does not work,
	// show the history rather than leaving "loading" on the screen (v0.3.3 test).
	const closeAutoOpened = async (why: string, noteId: string) => {
		if (!(await close(why))) {
			note('could not switch back: showing the history instead');
			await showHistory(noteId);
		}
	};

	// The view became visible: by Joplin's update or by the view's own "shown"
	// message, whichever comes first (Joplin does not always send an update).
	const handleShown = async (noteId: string | null, source: 'update' | 'webview') => {
		const visible = await isVisible();
		note(`${source === 'update' ? 'onUpdate' : 'webview shown'} visible=${visible} note=${!noteId ? 'none' : noteId === historyNoteId ? 'history note' : 'other'}${closing ? ' (closing)' : ''}`);
		if (!visible || !noteId || closing) return;
		if (noteId === historyNoteId) {
			// Already showing this note's history. An update means the note may have changed.
			if (source === 'update') await session.load(noteId);
			return;
		}
		const first = !firstShownSeen;
		firstShownSeen = true;
		const startupReopen = first && (reopenExpected === null
			? Date.now() - setupAt < STARTUP_REOPEN_WINDOW_MS
			: reopenExpected);
		if (startupReopen) {
			await closeAutoOpened('re-opened by Joplin at startup', noteId);
			return;
		}
		const sinceNoteChange = Date.now() - lastNoteChangeAt;
		const noteChangeReopen = shownAtNoteChange && sinceNoteChange < AUTO_REOPEN_WINDOW_MS;
		shownAtNoteChange = false;
		if (noteChangeReopen) {
			await closeAutoOpened('re-opened by Joplin after a note change', noteId);
			return;
		}
		// Shown by Joplin's own "toggle editor" button: show this note's history.
		note(`shown by the toggle editor button (${sinceNoteChange} ms after a note change)`);
		await showHistory(noteId);
	};

	// The main window's note changed. Leaving the note ends the history view,
	// like Joplin's own history viewer.
	const handleNoteChange = async (noteId: string | null) => {
		lastNoteChangeAt = Date.now();
		const visible = await isVisible();
		// Joplin destroys the webview when it is hidden, so the view cannot report
		// that (v0.3.6 test) and historyNoteId may be stale. The setting Joplin
		// uses to re-open the view empties on hiding (v0.3.7 test).
		const remembered = viewRememberedAsShown(await globalSetting(SHOWN_EDITOR_VIEWS_SETTING));
		shownAtNoteChange = visible || (remembered === null ? historyNoteId !== null : remembered);
		note(`note changed (view visible=${visible}, remembered as shown=${remembered === null ? 'unknown' : remembered}, history note set=${historyNoteId !== null})`);
		if (noteId !== historyNoteId && (historyNoteId || visible)) await close('note changed');
	};

	await joplin.views.editors.register(VIEW_ID, {
		onSetup: async (handle: string) => {
			if (!isMainWindowHandle(handle)) {
				note('onSetup for another window: not used');
				return;
			}
			viewHandle = handle;
			setupAt = Date.now();
			note(`onSetup (left open at the last exit: ${reopenExpected === null ? 'unknown' : reopenExpected})`);
			await joplin.views.editors.addScript(handle, './ui/webview/panel.css');
			await joplin.views.editors.addScript(handle, './ui/webview/panel.js');
			await joplin.views.editors.onMessage(handle, async (message: any) => {
				if (message && message.type === 'shown') {
					await handleShown(windowNoteId, 'webview');
					return null;
				}
				await context.handleMessage(message, {
					session,
					setDisplayMode: mode => {
						displayMode = mode;
					},
					close: async () => {
						await close('close button');
					},
				});
				return null;
			});
			// Called when the note changes or when the view becomes visible.
			await joplin.views.editors.onUpdate(handle, async event => {
				if (event.noteId) windowNoteId = event.noteId;
				await handleShown(event.noteId || null, 'update');
			});
		},
		// Called for each window's view when that window's note changes (and at
		// startup), whether the view is shown or not.
		onActivationCheck: async event => {
			if (!isMainWindowHandle(event.handle)) return false;
			const previous = windowNoteId;
			const noteId = event.noteId || null;
			windowNoteId = noteId;
			note(`onActivationCheck (${previous === null ? 'first' : previous === noteId ? 'same note' : 'note changed'})`);
			// Do not hold up the activation check: closing waits for Joplin.
			if (previous !== null && previous !== noteId) void handleNoteChange(noteId);
			return !!noteId;
		},
	});

	return {
		show: async (noteId: string) => {
			// A note open in its own window: the main window shows another note.
			if (windowNoteId && noteId !== windowNoteId) {
				note('requested from another window');
				return false;
			}
			// The history is already shown here for this note. The request may
			// come from another window showing the same note: no API tells the
			// windows apart, so the caller opens a dialog in the focused window
			// (F15 test, item 7). In the main window, "Refresh" reloads instead.
			if (await isVisible()) {
				note('history already shown in the main window: leaving it to the dialog');
				return false;
			}
			if (!viewHandle) {
				note('the main window\'s view is not set up yet');
				return false;
			}
			startHistory(noteId);
			// showEditorPlugin looks for the view among the focused window's views:
			// when that is another window showing the same note, the main window's
			// view is not found there and stays hidden.
			await joplin.commands.execute('showEditorPlugin', viewHandle, true);
			await wait(300);
			const visible = await isVisible();
			note(`after showing the view: visible=${visible}`);
			if (!visible) {
				historyNoteId = null;
				note('requested from another window showing the same note');
				return false;
			}
			await session.load(noteId, { reloadHistory: true });
			return true;
		},
		pickedSelectionFor: (noteId: string) => (historyNoteId === noteId ? session.pickedSelection : null),
		redraw: () => session.redraw(),
	};
}
