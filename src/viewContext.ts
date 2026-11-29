import joplin from 'api';
import { SettingItemType } from 'api/types';
import { CurrentNote } from './core/comparison';
import { HistorySession, HistorySource, Render } from './core/historySession';
import { CONTEXT_LINE_CHOICES, contextLines, DEFAULT_CONTEXT_LINES, DIFF_FONT_SIZE_MAX, DIFF_FONT_SIZE_MIN, diffFontFamily, diffFontSize, initialMode, InitialMode, modeToOpenWith, NO_FOLDING } from './core/viewSettings';
import { joplinRevisionFetcher } from './history/joplinFetcher';
import { RevisionRepository } from './history/revisionRepository';
import { DateTimeFormat } from './ui/dateFormat';
import { stringsFor, Strings } from './ui/i18n';
import { DisplayMode, PanelState, RenderOptions } from './ui/panelView';

// What the editor view (main window) and the dialog (other windows, F15)
// share: the plugin's settings, the note history, and the handling of the
// buttons on the history diff screen.

// F3: the display mode the user picked last. Internal: not shown in Options.
const DISPLAY_MODE_SETTING = 'displayMode';
// F9: whether trailing whitespace and line endings are ignored.
const IGNORE_WHITESPACE_SETTING = 'ignoreWhitespace';
// F14: the settings screen.
const SETTINGS_SECTION = 'noteHistoryDiff';
const DIFF_FONT_SIZE_SETTING = 'diffFontSize';
const CONTEXT_LINES_SETTING = 'contextLines';
const CHAR_HIGHLIGHT_SETTING = 'charHighlight';
const INITIAL_MODE_SETTING = 'initialMode';
const WRAP_LINES_SETTING = 'wrapLines';
const VIEW_SETTINGS = [DIFF_FONT_SIZE_SETTING, CONTEXT_LINES_SETTING, CHAR_HIGHLIGHT_SETTING, INITIAL_MODE_SETTING, WRAP_LINES_SETTING, IGNORE_WHITESPACE_SETTING];

export async function globalSetting(key: string): Promise<any> {
	try {
		return await joplin.settings.globalValue(key);
	} catch (error) {
		return null;
	}
}

async function pluginSetting(key: string): Promise<any> {
	try {
		return await joplin.settings.value(key);
	} catch (error) {
		return null;
	}
}

async function historySettings(): Promise<PanelState> {
	const enabled = await globalSetting('revisionService.enabled');
	const intervalMs = await globalSetting('revisionService.intervalBetweenRevisions');
	const ttlDays = await globalSetting('revisionService.ttlDays');
	return {
		kind: 'no-history',
		enabled: typeof enabled === 'boolean' ? enabled : null,
		intervalMinutes: typeof intervalMs === 'number' ? Math.round(intervalMs / 60000) : null,
		ttlDays: typeof ttlDays === 'number' ? ttlDays : null,
	};
}

// A place that shows the history diff, as seen by the shared message handling.
export interface ViewTarget {
	session: HistorySession;
	// F3: the layout shown now; the view already switched when a message says so.
	setDisplayMode(mode: DisplayMode): void;
	// "Close" on the screen (the editor view only; a dialog has its own button).
	close?(): Promise<void>;
}

export class ViewContext {
	public readonly repository = new RevisionRepository(joplinRevisionFetcher);
	public ignoreWhitespace = true;
	// The layout chosen last with the view's buttons (remembered).
	public lastUsedMode: DisplayMode = 'side';
	private diffFontSizeSetting: unknown = 0;
	private contextSetting: number | null = DEFAULT_CONTEXT_LINES;
	private charHighlight = true;
	private openWith: InitialMode = 'last';
	private wrapLines = true;
	// Joplin's date and time formats (Options > General) and the editor's
	// font size and monospace font family (Options > Editor, F14), read
	// again on every load so that a change applies the next time.
	private dateTimeFormat: DateTimeFormat = { date: null, time: null };
	private editorFontSize: unknown = null;
	private editorMonospaceFont: unknown = null;

	public readonly source: HistorySource;

	private constructor(public readonly strings: Strings) {
		this.source = {
			loadNote: async (noteId: string): Promise<CurrentNote> => {
				const row = await joplin.data.get(['notes', noteId], { fields: ['id', 'title', 'body', 'updated_time'] });
				return { title: row.title, body: row.body, updatedTime: row.updated_time };
			},
			rebuilderFor: noteId => this.repository.rebuilderFor(noteId),
			invalidate: () => this.repository.invalidate(),
			noHistoryState: historySettings,
			beforeLoad: () => this.readJoplinFormats(),
		};
	}

	// Registers the settings (F14) and reads them.
	public static async create(): Promise<ViewContext> {
		const context = new ViewContext(stringsFor(await globalSetting('locale')));
		await context.registerSettings();
		await context.readSettings();
		const lastUsed = await pluginSetting(DISPLAY_MODE_SETTING);
		context.lastUsedMode = lastUsed === 'unified' ? 'unified' : 'side';
		return context;
	}

	public newSession(render: Render): HistorySession {
		return new HistorySession(this.source, render, () => this.ignoreWhitespace);
	}

	// F14: the layout a newly opened history diff starts with.
	public modeToOpenWith(): DisplayMode {
		return modeToOpenWith(this.openWith, this.lastUsedMode);
	}

	public renderOptions(mode: DisplayMode, inDialog: boolean): RenderOptions {
		return {
			format: this.dateTimeFormat,
			mode,
			ignoreWhitespace: this.ignoreWhitespace,
			diffFontFamily: diffFontFamily(this.editorMonospaceFont),
			diffFontSize: diffFontSize(this.diffFontSizeSetting, this.editorFontSize),
			context: this.contextSetting,
			inline: this.charHighlight,
			wrap: this.wrapLines,
			inDialog,
		};
	}

	// F14: calls back when a setting that changes the screen changes.
	public async onViewSettingsChange(callback: () => Promise<void>): Promise<void> {
		await joplin.settings.onChange(async event => {
			if (!event.keys.some(key => VIEW_SETTINGS.includes(key))) return;
			await this.readSettings();
			await callback();
		});
	}

	// The buttons on the history diff screen (src/ui/webview/panel.js).
	public async handleMessage(message: any, target: ViewTarget): Promise<void> {
		if (!message) return;
		const session = target.session;
		switch (message.type) {
		case 'close':
			if (target.close) await target.close();
			break;
		case 'refresh':
			await session.reload();
			break;
		case 'select':
			if (typeof message.from === 'string' && typeof message.to === 'string') await session.select(message.from, message.to);
			break;
		case 'pair-older':
			await session.step('older');
			break;
		case 'pair-newer':
			await session.step('newer');
			break;
		case 'copyText':
			// Issue #3: "Copy" in the right-click menu, when the webview could not copy by itself.
			if (typeof message.text === 'string') await joplin.clipboard.writeText(message.text);
			break;
		case 'whitespace':
			if (typeof message.ignore === 'boolean') {
				this.ignoreWhitespace = message.ignore;
				await joplin.settings.setValue(IGNORE_WHITESPACE_SETTING, this.ignoreWhitespace);
				await session.recompute();
			}
			break;
		case 'mode':
			if (message.mode === 'side' || message.mode === 'unified') {
				// The view already switched; remember the choice for next time.
				target.setDisplayMode(message.mode);
				this.lastUsedMode = message.mode;
				await joplin.settings.setValue(DISPLAY_MODE_SETTING, message.mode);
			}
			break;
		}
	}

	private async readSettings(): Promise<void> {
		this.diffFontSizeSetting = await pluginSetting(DIFF_FONT_SIZE_SETTING);
		this.contextSetting = contextLines(await pluginSetting(CONTEXT_LINES_SETTING));
		this.charHighlight = (await pluginSetting(CHAR_HIGHLIGHT_SETTING)) !== false;
		this.openWith = initialMode(await pluginSetting(INITIAL_MODE_SETTING));
		this.wrapLines = (await pluginSetting(WRAP_LINES_SETTING)) !== false;
		this.ignoreWhitespace = (await pluginSetting(IGNORE_WHITESPACE_SETTING)) !== false;
	}

	private async readJoplinFormats(): Promise<void> {
		const date = await globalSetting('dateFormat');
		const time = await globalSetting('timeFormat');
		this.dateTimeFormat = { date: typeof date === 'string' ? date : null, time: typeof time === 'string' ? time : null };
		this.editorFontSize = await globalSetting('style.editor.fontSize');
		this.editorMonospaceFont = await globalSetting('style.editor.monospaceFontFamily');
	}

	// F14: the settings screen (Options > Note History Diff). The display mode
	// stays internal: it is the layout chosen last with the view's buttons.
	private async registerSettings(): Promise<void> {
		const strings = this.strings;
		await joplin.settings.registerSection(SETTINGS_SECTION, { label: strings.panelTitle, iconName: 'fas fa-history' });
		const contextOptions: Record<number, string> = {};
		for (const lines of CONTEXT_LINE_CHOICES) contextOptions[lines] = String(lines);
		contextOptions[NO_FOLDING] = strings.doNotFold;
		await joplin.settings.registerSettings({
			[DISPLAY_MODE_SETTING]: {
				value: 'side',
				type: SettingItemType.String,
				public: false,
				label: 'Display mode (side or unified)',
			},
			[DIFF_FONT_SIZE_SETTING]: {
				value: 0,
				type: SettingItemType.Int,
				public: true,
				section: SETTINGS_SECTION,
				label: strings.settingDiffFontSize,
				description: strings.settingDiffFontSizeDescription(DIFF_FONT_SIZE_MIN, DIFF_FONT_SIZE_MAX),
				minimum: 0,
				maximum: DIFF_FONT_SIZE_MAX,
				step: 1,
			},
			[CONTEXT_LINES_SETTING]: {
				value: DEFAULT_CONTEXT_LINES,
				type: SettingItemType.Int,
				public: true,
				section: SETTINGS_SECTION,
				isEnum: true,
				options: contextOptions,
				label: strings.settingContextLines,
			},
			[CHAR_HIGHLIGHT_SETTING]: {
				value: true,
				type: SettingItemType.Bool,
				public: true,
				section: SETTINGS_SECTION,
				label: strings.settingCharHighlight,
			},
			[INITIAL_MODE_SETTING]: {
				value: 'last',
				type: SettingItemType.String,
				public: true,
				section: SETTINGS_SECTION,
				isEnum: true,
				options: { last: strings.lastUsedMode, side: strings.modeSideBySide, unified: strings.modeUnified },
				label: strings.settingInitialMode,
			},
			[WRAP_LINES_SETTING]: {
				value: true,
				type: SettingItemType.Bool,
				public: true,
				section: SETTINGS_SECTION,
				label: strings.settingWrapLines,
			},
			[IGNORE_WHITESPACE_SETTING]: {
				value: true,
				type: SettingItemType.Bool,
				public: true,
				section: SETTINGS_SECTION,
				label: strings.ignoreWhitespace,
			},
		});
	}
}
