# F15 の検討メモ（大きなダイアログ・別ウィンドウでの表示）

仕様書（`docs/spec.md`）3 章の F15 に着手する前に、設計の不明点と課題を整理するメモです。決まったことは、方針が固まってから仕様書（原本と `docs/spec.md`）に移します。このメモは検討の経過を残すためのもので、仕様ではありません。

- 作成：2026-11-29（ブランチ `f15-study`）
- 対象の Joplin：プラグインの最小バージョン 3.7（`src/manifest.json`）。本体のソースは dev ブランチ（2026-11-29 時点）を読んだ
- 本体のソースは AGPL のため、読んで仕組みを確かめるだけにし、コードは写さない

## 進め方

| 項番 | 内容 | 状態 |
| --- | --- | --- |
| 0 | F15 の範囲を確かめる（(a) と (b) に分ける） | 済（このメモの「F15 の範囲」） |
| 1 | 今の設計をもとに、不明点と課題を洗い出す | 済（課題一覧） |
| 2 | このリポジトリと Joplin の技術文書（`readme/`）、プラグイン API、本体のソースを確かめる | 済（「調べた結果」の列） |
| 3 | 項番 2 をもとに、課題を見直す | 済 |
| 4 | ほかのプラグインとフォーラムで、関係のある事例を探す | 済（参考資料） |
| 5 | 項番 4 をもとに、課題をさらに見直す | 済（実現方式の候補） |
| 6 | 机上で決めきれない点を、小さな試作で Joplin 上で確かめる（結果は `docs/prototype.md` に記入） | 未着手 |
| 7 | 方針をユーザーが決め、仕様書（原本と `docs/spec.md`）を更新する | 未着手 |

## F15 の範囲

仕様書の F15 には、性質の違う 2 つの要望が入っている。使う API も課題も違うので、分けて検討する。

- **(a) 大きなダイアログ**：表示の幅が狭いとき（600 px 未満で 1 列表示になる。F3）でも横並びで読めるように、同じ差分を大きなダイアログで開く
- **(b) 別ウィンドウ**：ノートを別ウィンドウで開いたときに、そのウィンドウで履歴を表示する。今は「メインウィンドウでだけ使えます」と案内している（4 章「表示の動き」、v0.3.9 で決定）

最後に「(a) と (b) を一緒に作るか、分けるか」を決める（「ユーザーが決めること」）。

## 今の設計（前提）

- 差分は、エディタビュー（`joplin.views.editors`）でエディタの場所に表示する。すべてのノートで「有効」と答えてふだんは隠しておき、`showEditorPlugin` で出して、`toggleEditorPlugin` で戻す（5 章「エディタビューの開け閉め」）
- Joplin は、開いていたビューを設定 `plugins.shownEditorViewIds` に覚えて、ノートの切り替えや再起動のあとに自動で開き直す。プラグインはこの設定を読み、自動で開いたときは元のエディタに戻す
- エディタビューはウィンドウごとに作られる。メインウィンドウのビュー（ハンドルの末尾 `-historyDiffView-default`）だけを使い、ほかのウィンドウのビューは「無効」と答える
- 画面は `src/ui/panelView.ts` が HTML を作り、`setHtml` で描く。webview 側（`src/ui/webview/panel.js`）からは `postMessage` で操作を伝える。表示されたことは `shown` メッセージで知らせる（`ResizeObserver`）。600 px で横並びと 1 列を CSS で切り替える
- 制御は `src/editorViewController.ts` に集まっている（ビューの開け閉め、セッション、設定、メッセージの処理）
- v0.3.8 で別ウィンドウにも履歴を出そうとしたが、v0.3.9 でやめた。理由は次の 3 つ（`docs/prototype.md`）
  - 同じノートを両方のウィンドウで開くと、操作したウィンドウを区別できない
  - `toggleEditorPlugin` は、フォーカスのあるウィンドウにしか効かない
  - `plugins.shownEditorViewIds` はウィンドウを区別しない

## 課題一覧

「状態」の意味：**判明**＝資料やソースで確かめた。**要検証**＝試作で Joplin 上で確かめる（項番 6）。**要決定**＝ユーザーが決める。

### A. 大きなダイアログ（(a)）

| ID | 課題 | 調べた結果（根拠） | 状態 |
| --- | --- | --- | --- |
| A1 | ダイアログをどこまで大きくできるか | `setFitToContent(false)` で大きさが固定になる。本体の CSS では幅 90vw・高さ 90vh（`user-webview-dialog.scss`）。API の説明（`JoplinViewsDialogs.d.ts`）では「90vw と 80vh」と書かれていて食い違う。大きさを数値で指定する API はない | 判明（実際の値は要検証） |
| A2 | ダイアログの下のボタン行 | ボタン行は必ず描かれる。ボタンを指定しないと OK と Cancel が出る。`setButtons([])` にしてもボタン行の余白は残る（フォーラム 14552 で「裏技」と言われている） | 判明 |
| A3 | ウィンドウいっぱいに広げられるか | API ではできない。Excalidraw プラグインは、Joplin の画面全体に効く CSS（`joplin.window.loadChromeCssFile`）で、ダイアログの `--content-width` などを 100% にし、ボタン行を消している。ただし、本体の内部の HTML 構造（`.user-webview-dialog` など）に頼るため、Joplin の更新で崩れるおそれがある | 判明（リスクあり） |
| A4 | A3 の CSS を、このプラグインのダイアログだけに効かせる方法 | Excalidraw は、ダイアログの中の iframe から親の DOM に class を付けている。この方法は、webview の分離（設定 `featureFlag.plugins.isolatePluginWebViews`）が有効だと親の DOM に触れず、使えない。iframe の id がビューのハンドルになる（`UserWebview.tsx`）ので、`:has(iframe[id=…])` で絞り込めば親の DOM に触れずに済む見込み | 要検証 |
| A5 | ダイアログの閉じ方 | プラグインからダイアログを閉じる API はない。閉じる方法は 3 つ：ボタン行のボタンを押す、Esc（ボタンに `cancel`・`no`・`reject` のどれかがあるときだけ）、webview の中でフォームを送信する（「送信」側のボタンを押したことになる）。Esc は webview の中で押しても伝わる（`UserWebviewIndex.js`）。ただし分離が有効だと、Esc が webview に届かないことがある（本体 Issue #13718 への対処あり） | 判明（ボタン行を消したときの閉じ方は要検証） |
| A6 | ダイアログからプラグインへの操作の伝え方 | `JoplinViewsDialogs` には `onMessage` がないが、`joplin.views.panels.onMessage(ダイアログのハンドル, …)` で受け取れる（ハンドルからビューを探すだけで、種類を確かめていない。`JoplinViewsPanels.ts`）。プラグインから webview への `postMessage` はメインウィンドウ宛てに送られる（`WebviewController.ts`）。今の設計は `setHtml` で描くので、影響は小さい | 判明（動きは要検証） |
| A7 | ダイアログはモーダル | 開いている間、後ろの Joplin の画面は操作できない。ノートの切り替えは起きないので、エディタビューのような「別のノートを開いたら閉じる」処理はいらない。一方、ダイアログを開いたまま差分の横でノートを編集する、という使い方はできない | 判明 |
| A8 | ダイアログを開いている間のノートの更新 | ダイアログには `onUpdate` がない。同期などでノートが変わっても知らせは来ない。「再読み込み」ボタンで読み直す | 判明 |
| A9 | テーマ・書体・右クリックの「コピー」 | テーマの CSS 変数（`--joplin-…`）はダイアログの webview にも渡される（`plugin_theming.md`）。右クリックメニュー（`menuPopupFromTemplate`）とコピー（Issue #1、#3）の動きは、エディタビューと同じになるか確かめる | 要検証 |
| A10 | 90vw でも狭いとき | ウィンドウ自体が狭いと、90vw でも 600 px に届かず 1 列になる（約 667 px 未満）。A3 でウィンドウいっぱいにしても、ウィンドウより広くはならない | 判明 |
| A11 | ダイアログのハンドルの使い回し | ダイアログは作ったら消せない。1 つ作って使い回す。`setFitToContent` の状態はハンドルに残る | 判明 |

### B. 別ウィンドウ（(b)）

| ID | 課題 | 調べた結果（根拠） | 状態 |
| --- | --- | --- | --- |
| B1 | 別ウィンドウのエディタビューを、メインと同じ方法で使えるか | 難しい。`showEditorPlugin` と `toggleEditorPlugin` は、フォーカスのあるウィンドウのビューだけを対象にする。`plugins.shownEditorViewIds` には、ウィンドウを区別しないエディタの種類の ID が保存される（本体の `showEditorPlugin.ts`）。v0.3.9 でやめた理由は、今も解消していない | 判明 |
| B2 | ダイアログはどのウィンドウに出るか | フォーカスのあるウィンドウに出る（表示中のダイアログはウィンドウごとの状態に入る。`PluginDialogs.tsx`、`WindowCommandsAndDialogs.tsx`）。`open()` は、ほかのウィンドウに出ている同じダイアログを閉じる（API の説明）。つまり、別ウィンドウで履歴ボタンを押してダイアログを開けば、そのウィンドウに出る見込み | 判明（動きは要検証） |
| B3 | 別ウィンドウで、どのノートの履歴を出すか | `joplin.workspace.selectedNote()` は、フォーカスのあるウィンドウのノートを返す。ボタンを押した直後なら、そのウィンドウのノートになる | 判明 |
| B4 | ウィンドウが開いたこと・閉じたこと・フォーカスを知る API | 公開 API（3.7 の型定義）には、ウィンドウの ID も、どのウィンドウにフォーカスがあるかも出ていない。新しいウィンドウでエディタビューが作られると `onSetup` が呼ばれるが、閉じたときの知らせはない（Excalidraw の README、フォーラム） | 判明 |
| B5 | 差分専用の別ウィンドウを開けるか | パネルを別ウィンドウに切り離す API はない（フォーラム 50122 で要望と試作が出ているが、本体には入っていない）。webview から `window.open` で開けるのは `about:blank` だけで、それ以外は拒否される（`ElectronAppWrapper.ts`）。`about:blank` に自前で画面を作ると、テーマ、メッセージのやり取り、ウィンドウの開け閉めをすべて自分で作ることになる | 判明 |
| B6 | Excalidraw の「新しいウィンドウで編集」の方法 | コマンド `openNoteInNewWindow` でノートを新しいウィンドウで開き、フォーカスが移るのを待って（`onNoteSelectionChange`、最大 1.5 秒）、そのウィンドウにウィンドウいっぱいのダイアログを出す。フォーカスの移り方によっては、別のウィンドウに出ることがある（README に注意書きあり）。タイトルバーでウィンドウを閉じても、プラグインに知らせは来ない | 判明 |
| B7 | 別ウィンドウにあるもの・ないもの | 別ウィンドウはエディタだけで、サイドバーやパネルはない。メニューバーはすべてのウィンドウで共通。ダイアログは出せる（`background_windows.md`、本体 PR #11181）。chrome CSS（A3）は、別ウィンドウにも読み込まれる（`StyleSheetContainer` が `EditorWindow.tsx` でも使われている） | 判明 |
| B8 | 同じノートを両方のウィンドウで開いているとき | ダイアログ方式なら、ボタンを押したウィンドウに出る（B2）。エディタビュー方式で問題になった「どちらのウィンドウか区別できない」は起きない見込み | 要検証 |

### C. 全体に関わること

| ID | 課題 | 調べた結果（根拠） | 状態 |
| --- | --- | --- | --- |
| C1 | 何のために大きくするのか | 今は、エディタの場所の幅がサイドバーとノート一覧の分だけ狭くなる。ダイアログ（90vw）なら、ほぼウィンドウの幅になる。Joplin 本体の開発者は、全体を使いたいときはエディタビューを使い、サイドバーとノート一覧を隠せばよいと答えている（フォーラム 50122）。そのため、ダイアログを作らずに「サイドバーとノート一覧を隠す」（コマンド `toggleSideBar`、`toggleNoteList`）という代わりの案もある。ただし、利用者の画面の配置を変えてしまい、元に戻す処理も要る | 要決定 |
| C2 | 操作の入口 | 候補：①履歴の画面に「大きく表示」ボタンを置く、②新しいコマンド（メニュー・ショートカット）、③設定で「いつもダイアログで開く」。(b) では、別ウィンドウで履歴ボタンを押したときに、案内の代わりにダイアログを開く | 要決定 |
| C3 | エディタビューとダイアログの間で状態を引き継ぐか | 選んだ版（比較元・比較先）、表示方式、空白を無視する設定を、ダイアログを開くときと閉じるときに引き継ぐか。ダイアログを開いている間もエディタビューは後ろに残る | 要決定 |
| C4 | コードの組み立て | `editorViewController.ts` に、エディタビューの開け閉めとセッション（版の選択、差分の計算）が一緒に入っている。表示先（エディタビュー／ダイアログ）を差し替えられるように、セッションと表示先を分ける作り直しが要る。テスト（Jest 117 件）の手直しも出る | 判明（規模は設計時に見積もる） |
| C5 | webview 側の違い | `shown` メッセージ（表示されたことの検知）はエディタビュー専用で、ダイアログでは不要。600 px で切り替える CSS は、そのまま使える。「閉じる」ボタンは、ダイアログではダイアログを閉じる動きにする | 判明 |
| C6 | 翻訳と文書 | 新しいボタンや案内の文言を 11 言語に翻訳する。README（英日）、CHANGELOG（英日）、仕様書 3〜5 章を更新する | 判明 |
| C7 | 設定を増やすか | C2 の③のように設定を増やすなら、実装前に項目を提示して了承を得る（F14 と同じ決まり） | 要決定 |
| C8 | モバイル版（F16）との関係 | ダイアログはモバイル版にもある（本体の `plugins.md`）。エディタの場所に出す今の方式より、ダイアログ方式のほうがモバイル版に持っていきやすい可能性がある。F16 の着手時に改めて確かめる | 参考 |
| C9 | Joplin の内部構造への依存 | A3・A4 は、本体の内部の HTML と class 名に頼る。Joplin の更新で崩れても、ふつうの大きさのダイアログ（A1）に戻るだけで済むように作る（ボタン行は、CSS が効かなくても閉じられるようにする） | 要決定（使うかどうか） |

## 実現方式の候補

### 案の見分け方：ダイアログをどのウィンドウに出すか

どの案でも、「ダイアログ」は同じ部品（`joplin.views.dialogs`）です。違うのは、どのウィンドウの中に出すかです。ダイアログはウィンドウの中に重ねて描くもので、そのウィンドウの外には出られず、利用者が動かしたり大きさを変えたりはできません。別ウィンドウは OS の独立した窓で、動かせて、大きさも変えられます（b2・b4 はダイアログを使わない案なので、表と図から外しています）。

| 案 | ダイアログを出すウィンドウ | 該当 |
| --- | --- | --- |
| a1・a2 | メインウィンドウ | (a) |
| b1 | 利用者がすでに開いている別ウィンドウ | (b) |
| b3 | プラグインが新しく開く別ウィンドウ | (b) |

![F15 の実現方式：ダイアログをどのウィンドウに出すか（a1・a2、b1、b3 の概略）](images/f15-options.svg)

### (a) 大きなダイアログ

| 案 | 内容 | よい点 | 気になる点 |
| --- | --- | --- | --- |
| a1 | 公開 API だけで、90vw × 90vh（または 80vh）のダイアログを開く | 公開 API だけで済み、Joplin の更新に強い | ボタン行が残る。ウィンドウが狭いと効果が小さい（A10） |
| a2 | a1 に chrome CSS を加え、ボタン行を消して、ウィンドウいっぱいに広げる（Excalidraw と同じ考え方） | いちばん広く使える。「閉じる」を差分の画面の中に置ける | 内部構造に頼る（A3、C9）。このダイアログだけに効かせる方法を確かめる必要がある（A4） |
| a3 | ダイアログを作らず、履歴を表示する間だけサイドバーとノート一覧を隠す | 今のエディタビューのまま。モーダルにならない | 利用者の画面の配置を変える。元に戻す処理と、Joplin を終了したときの扱いが要る（C1） |

### (b) 別ウィンドウ

| 案 | 内容 | よい点 | 気になる点 |
| --- | --- | --- | --- |
| b1 | 別ウィンドウで履歴ボタンを押したら、そのウィンドウにダイアログを開く（a1 か a2 と同じダイアログ） | (a) のダイアログをそのまま使える。B1 の問題を避けられる | 別ウィンドウではエディタの場所に出ず、ダイアログになる（メインウィンドウと出方が違う） |
| b2 | 別ウィンドウのエディタビューにも出す（v0.3.8 の作り直し） | メインウィンドウと同じ出方になる | B1 の制約が残り、v0.3.9 でやめた問題がそのまま起きる。勧めない |
| b3 | 「新しいウィンドウで差分を開く」コマンド：`openNoteInNewWindow` でノートを新しいウィンドウに開き、そこへウィンドウいっぱいのダイアログを出す（Excalidraw と同じ方法） | 差分を独立したウィンドウで見られ、メインウィンドウはそのまま使える（ダイアログのモーダルは、そのウィンドウの中だけ） | フォーカスの移り方しだいで、別のウィンドウに出ることがある（B6）。ウィンドウを閉じても知らせがない。a2 の CSS が前提になる |
| b4 | webview から `window.open('about:blank')` で専用のウィンドウを作る | 自由度が高い | テーマ、メッセージ、開け閉めをすべて自前で作る。本体が想定していない使い方で、壊れやすい。勧めない |

### 今の時点での見立て

- (a) は a1 を土台にし、a2 の CSS は「効けば広がる、効かなくても a1 として使える」形で足すのがよさそう（C9）
- (b) は b1 がいちばん素直。b3 は b1 の後に、必要なら足す
- どちらも、セッション（版の選択と差分の計算）と表示先を分ける作り直し（C4）が先に要る

## 試作で確かめること（項番 6 の候補）

1. `setFitToContent(false)` の実際の大きさ（90vh か 80vh か）と、ボタン行の見え方（A1、A2）
2. ダイアログの webview で、今の差分の画面（`panelView.ts` と `panel.js`、`panel.css`）がそのまま動くか。版の選択、表示方式の切り替え、前後の変更へのジャンプ、右クリックの「コピー」、範囲選択のコピー（A6、A9）
3. `joplin.views.panels.onMessage` でダイアログからのメッセージを受け取れるか（A6）
4. chrome CSS で、このプラグインのダイアログだけをウィンドウいっぱいに広げ、ボタン行を消せるか。`:has()` による絞り込みが効くか（A3、A4）
5. ボタン行を消したときに、Esc と画面の中の「閉じる」ボタン（フォームの送信）で閉じられるか（A5）
6. 別ウィンドウで履歴ボタンを押したときに、そのウィンドウにダイアログが出るか。同じノートを両方のウィンドウで開いているときはどうか（B2、B8）
7. b3 を採るなら、`openNoteInNewWindow` のあとにダイアログが新しいウィンドウに出るか（B6）
8. webview の分離（`featureFlag.plugins.isolatePluginWebViews`）を有効にしたときに、2〜5 が動くか

## ユーザーが決めること（項番 7 の前）

1. F15 の (a) と (b) を一緒に作るか、分けて出すか
2. (a) の方式：a1（公開 API だけ）、a2（chrome CSS でウィンドウいっぱい）、a3（サイドバーとノート一覧を隠す）
3. (b) の方式：b1（別ウィンドウにはダイアログで出す）を採るか、b3（新しいウィンドウで開く）も加えるか
4. 操作の入口（C2）と、エディタビューとの状態の引き継ぎ（C3）
5. 設定を増やすか（C7）。増やす場合は、項目を別に提示する

## 参考資料

### Joplin の技術文書・API

- [readme/dev/spec/background_windows.md](https://github.com/laurent22/joplin/blob/dev/readme/dev/spec/background_windows.md)（複数ウィンドウの仕組みと制限）
- [readme/dev/spec/plugins.md](https://github.com/laurent22/joplin/blob/dev/readme/dev/spec/plugins.md)（プラグインの仕組み）
- [readme/dev/spec/modal_focus_management.md](https://github.com/laurent22/joplin/blob/dev/readme/dev/spec/modal_focus_management.md)（モーダルのフォーカス）
- [readme/api/references/plugin_theming.md](https://github.com/laurent22/joplin/blob/dev/readme/api/references/plugin_theming.md)（テーマの CSS 変数）
- このリポジトリの `api/JoplinViewsDialogs.d.ts`、`api/JoplinViewsEditor.d.ts`、`api/JoplinViewsPanels.d.ts`、`api/JoplinWindow.d.ts`、`api/JoplinWorkspace.d.ts`、`api/types.ts`

### Joplin 本体のソース（dev ブランチ、読むだけ）

- `packages/app-desktop/services/plugins/UserWebviewDialog.tsx`、`UserWebviewDialogButtonBar.tsx`、`UserWebview.tsx`、`UserWebviewIndex.js`
- `packages/app-desktop/gui/styles/user-webview-dialog.scss`、`gui/WindowCommandsAndDialogs/PluginDialogs.tsx`
- `packages/lib/services/plugins/WebviewController.ts`、`api/JoplinViewsPanels.ts`、`api/JoplinWindow.ts`
- `packages/lib/commands/showEditorPlugin.ts`、`toggleEditorPlugin.ts`
- `packages/app-desktop/commands/openNoteInNewWindow.ts`、`ElectronAppWrapper.ts`（`setWindowOpenHandler`）
- `packages/app-desktop/gui/StyleSheets/StyleSheetContainer.tsx`、`gui/NoteEditor/EditorWindow.tsx`
- [PR #12041](https://github.com/laurent22/joplin/pull/12041)（エディタプラグインの複数ウィンドウ対応、`editors.register`）、[PR #11181](https://github.com/laurent22/joplin/pull/11181)（複数ウィンドウ対応）

### ほかのプラグイン

- [joplin-plugin-excalidraw](https://github.com/pmslava/joplin-plugin-excalidraw)（ウィンドウいっぱいのダイアログ、新しいウィンドウでの編集。`src/index.ts`、`src/excalidraw.css`）
- [plugin-yesyoukan](https://github.com/joplin/plugin-yesyoukan)（エディタビューの例。別ウィンドウの不具合 Issue #41）
- [joplin-plugin-drawio](https://github.com/marc0l92/joplin-plugin-drawio/blob/master/src/editorDialog.ts)（ダイアログでの編集）

### フォーラム

- [Feature request: allow plugin panels to be detached into their own window](https://discourse.joplinapp.org/t/feature-request-allow-plugin-panels-to-be-detached-into-their-own-window/50122)（2026-06〜09。本体の開発者の回答、`window.open`、Excalidraw の方法、`panels.detach()` の試作）
- [Resize plugin dialog](https://discourse.joplinapp.org/t/resize-plugin-dialog/14552)（ダイアログの大きさ、ボタンのないダイアログ）
- [JS/CSS and Size for Dialogs](https://discourse.joplinapp.org/t/js-css-and-size-for-dialogs/13494)
- [Note History Diff の紹介スレッド](https://discourse.joplinapp.org/t/note-history-diff-compare-two-revisions-of-a-note-side-by-side/51706)（F15 に関わる反応は今のところない）
