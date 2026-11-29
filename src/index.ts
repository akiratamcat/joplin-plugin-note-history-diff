import joplin from 'api';
import { registerNoteHistoryDiff } from './noteHistoryDiff';

joplin.plugins.register({
	onStart: async function() {
		await registerNoteHistoryDiff();
	},
});
