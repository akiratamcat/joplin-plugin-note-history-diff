import joplin from 'api';
import { MenuItemLocation, ToolbarButtonLocation } from 'api/types';
import { createHistoryDialog } from './dialogController';
import { registerEditorView } from './editorViewController';
import { ViewContext } from './viewContext';

export const SHOW_DIFF_COMMAND = 'noteHistoryDiff.showDiff';

// Sets up the plugin: the settings, the editor view of the main window, the
// dialog for other windows (F15), and the ways to open the history diff
// (spec section 4).
export async function registerNoteHistoryDiff(): Promise<void> {
	const context = await ViewContext.create();
	const editorView = await registerEditorView(context);
	const dialog = createHistoryDialog(context);

	await joplin.commands.register({
		name: SHOW_DIFF_COMMAND,
		label: context.strings.commandLabel,
		iconName: 'fas fa-history',
		execute: async () => {
			// The note of the focused window.
			const selected = await joplin.workspace.selectedNote();
			if (!selected) return;
			console.debug('Note History Diff: show requested');
			if (await editorView.show(selected.id)) return;
			// F15: a note open in another window gets a dialog in that window,
			// starting with the versions picked in the editor view, if any.
			try {
				await dialog.open(selected.id, editorView.pickedSelectionFor(selected.id));
			} catch (error) {
				console.error('Note History Diff: could not open the dialog', error);
			}
		},
	});

	await joplin.views.menuItems.create('noteHistoryDiff.showDiffMenu', SHOW_DIFF_COMMAND, MenuItemLocation.Tools);
	await joplin.views.toolbarButtons.create('noteHistoryDiff.showDiffButton', SHOW_DIFF_COMMAND, ToolbarButtonLocation.NoteToolbar);

	// F14: a changed setting applies to the history diff on screen at once.
	await context.onViewSettingsChange(async () => {
		await editorView.redraw();
		await dialog.redraw();
	});
}
