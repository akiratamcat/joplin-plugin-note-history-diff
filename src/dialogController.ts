import joplin from 'api';
import { Selection } from './core/historySession';
import { DisplayMode, PanelState, renderPanel } from './ui/panelView';
import { ViewContext } from './viewContext';

// F15: the history diff of a note open in another window, shown in a dialog
// in that window (spec sections 4 and 5). The editor view cannot be used
// there: `showEditorPlugin` / `toggleEditorPlugin` act on the focused window
// only, and Joplin remembers shown editor views without telling the windows
// apart (v0.3.8 / v0.3.9).
//
// What the dialog API allows (confirmed with the f15-prototype branch):
// - A dialog shows in the focused window: opened right after the button
//   press, it shows in the window where the button was pressed.
// - Its size cannot be set: `setFitToContent(false)` makes it a fixed size,
//   about nine tenths of the window.
// - The plugin cannot close it: the button row has "Close" with the id
//   "cancel", which also lets Esc close it. The screen's own "Close" button
//   is left out (renderPanel's inDialog).
// - Dialogs have no onMessage: the panels' one finds the view by its handle.
// - A dialog has no onUpdate: "Refresh" loads the note again.
// - One dialog is open at a time: open() closes it in another window.
// - A dialog cannot be deleted: one is created and used again.

const DIALOG_ID = 'historyDiffDialog';

export interface HistoryDialog {
	// Opens the dialog in the focused window with the history of the note,
	// starting with the given versions when they can be compared. Returns
	// when the dialog has opened, not when it closes.
	open(noteId: string, start: Selection | null): Promise<void>;
	// Draws the screen again after a display setting changed (F14).
	redraw(): Promise<void>;
}

export function createHistoryDialog(context: ViewContext): HistoryDialog {
	let handle: string | null = null;
	let displayMode: DisplayMode = context.lastUsedMode;
	// Counts the openings: when the dialog opens in another window, the
	// earlier opening ends, and must not end the new one.
	let openings = 0;
	const note = (line: string) => {
		console.debug(`Note History Diff: ${line}`);
	};

	const draw = async (state: PanelState) => {
		if (!handle) return;
		await joplin.views.dialogs.setHtml(handle, renderPanel(state, context.strings, context.renderOptions(displayMode, true)));
	};
	const session = context.newSession(draw);

	const ensureDialog = async (): Promise<string> => {
		if (handle) return handle;
		const created = await joplin.views.dialogs.create(DIALOG_ID);
		await joplin.views.dialogs.addScript(created, './ui/webview/panel.css');
		await joplin.views.dialogs.addScript(created, './ui/webview/panel.js');
		await joplin.views.dialogs.setFitToContent(created, false);
		await joplin.views.dialogs.setButtons(created, [{ id: 'cancel', title: context.strings.close }]);
		await joplin.views.panels.onMessage(created, async (message: any) => {
			// "shown" is for the editor view only (panel.js sends it everywhere).
			if (message && message.type === 'shown') return null;
			await context.handleMessage(message, {
				session,
				setDisplayMode: mode => {
					displayMode = mode;
				},
			});
			return null;
		});
		handle = created;
		return created;
	};

	// Waits for the dialog to close, then forgets the history shown.
	const watchClosing = async (opened: Promise<any>, mine: number) => {
		try {
			const result = await opened;
			note(`dialog closed (${result && result.id ? result.id : 'no button'})`);
		} catch (error) {
			console.error('Note History Diff: the dialog failed', error);
		}
		if (mine === openings) session.end();
	};

	return {
		open: async (noteId: string, start: Selection | null) => {
			const dialog = await ensureDialog();
			const mine = ++openings;
			displayMode = context.modeToOpenWith();
			session.end();
			await draw({ kind: 'loading' });
			note('opening the dialog');
			void watchClosing(joplin.views.dialogs.open(dialog), mine);
			await session.load(noteId, { reloadHistory: true, start });
		},
		redraw: () => session.redraw(),
	};
}
