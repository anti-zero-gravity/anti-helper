[English](./RESTORE_SPEC.md) | **日本語**

# `restore.js` 仕様書（出力保護・復元フック & CLI リファレンス）

`.agents/anti-helper/restore.js` は、Anti Helper が各ワークスペースへ自動同期する**出力保護（保存前アンマスク）／読取保護（読取後マスク）フックおよび補助 CLI エンジン**です。  
普段は自動で動作するためユーザーが意識する必要はありませんが、AI エージェントが特殊な操作（一時スクリプトの書き込み、区切り文字の一時変更、行範囲の直接切り出しなど）を行う際のリファレンスとして利用できます。

---

## 1. 自動フックの動作と対象スコープ

`.agents/hooks.json` により、以下のツール呼び出しで自動起動します。

| フック種別 | 対象ツール | 動作 |
|:---|:---|:---|
| `PreToolUse` (`--hook-overwrite`) | `write_file`, `edit_file` | 書き込み内容からマスク用区切り文字を**メモリ上で復元（アンマスク）**してからディスクへ保存する |
| `PostToolUse` (`--hook-read-mask`) | `read_file` | 読み取ったテキストへ登録語句のマスクを付与して AI へ返す |

- **既定の対象ファイル**: ワークスペース配下、および Antigravity セッションアーティファクト（`~/.gemini/antigravity/brain/<id>/` 等）配下の `.md` / `.txt` ファイル。
- **常時除外パス**: `.agents/`、`.agent/`、`.system_generated/` 配下は設定・システムファイル保護のため対象外（ただし `.agents/anti-helper/words.json` の書き込み時は誤混入した区切り文字の除去・正規化のみ実施）。

---

## 2. 1step インライン制御（ステートレス操作）

設定ファイルを書き換えず、**その1回のツール呼び出し（1 step）だけ**挙動を制御できます。途中でクォータ枯渇や再起動が起きても OFF 状態が残留しません。

### 2-1. `write_file` / `edit_file` 先頭1行ディレクティブ

`Content` または `Replacement`（`Edits` 配列では各要素の `Replacement`）の**先頭1行目**に記述します。保存前にディレクティブ行自体は自動削除されます。

| ディレクティブ | 意味 |
|:---|:---|
| `@0` | その1回だけ変換を**完全 OFF**（素通し）。`edit_file` では `Replacement` 先頭に置くだけで `Target` / `Replacement` 両方を素通し。空文字置換（削除）時は `"@0"` 単体指定に対応 |
| `@1` | `.md` / `.txt` 以外の拡張子（`.json`・`.js`・`.py` 等）に対し、その1回だけ変換を**強制 ON** |
| `@d=<記号>` | その1回だけ区切り文字を変更（`::` 等の複数文字も可。`edit_file` の `Target` は既定記号と指定記号の両方を認識） |
| `@r=<規則>` | その1回だけ復元規則を変更：`s` / `strict`（辞書と指定マップのみ厳密復元）、`a` / `all`（区切り文字を全除去）、未指定時は `smart` |
| `@s=<方式>` | その1回だけ1文字語のスタイルを指定：`wrap` / `prefix` / `suffix` / `no-read-mask` |
| `@m=<対応表>` | その1回だけの別表記・プレースホルダ置換（例：`@m=ALT1>ORIG1;ALT2>ORIG2`。区切りは `=>`・`>`・`:` に対応） |

- **複合指定**: 半角スペース区切りで1行に併用できます（例：`@1 @d=/ @r=s`）。
- Python の `@decorator` など通常の先頭 `@` 構文には干渉しません。

### 2-2. `read_file` の 1step 素通し読取

- `Path` 引数の途中にカレントディレクトリ表記 **`/./`**（または **`\.\`**）を含めて `read_file` を呼ぶと、その1回だけ読取マスクをスキップして生テキストを取得できます（例：`chapters/./ep01.md`）。

---

## 3. 永続設定ファイル（`.agents/anti-helper/anti_helper.config.json`）

拡張機能の UI と同期される `delimiter` に加え、以下のオプションを追記できます（拡張機能による更新時も他キーは保持されます）。

| キー | 型 | 既定値 | 説明 |
|:---|:---|:---|:---|
| `delimiter` | `string` | `"_"` | 拡張機能 UI と同期されるメイン区切り文字（1文字） |
| `delimiterOverride` | `string` | （未設定） | UI 同期より優先されるメイン区切り文字（複数文字可） |
| `extraDelimiters` | `string[]` | `[]` | メインに加えて同時復元する区切り文字の配列（例：`["/", "・"]`） |
| `rule` | `string` | `"smart"` | 復元規則：`"smart"`（既定） / `"strict"` / `"all"` |
| `singleCharStyle` | `string` | `"wrap"` | 1文字語のマスク方式：`"wrap"` / `"prefix"` / `"suffix"` / `"no-read-mask"`（読取時に1文字語を変換せず複合語への部分一致を防止） |
| `replacements` | `object` | `{}` | `{ "代替表記": "本来表記" }` 形式の常設ペア置換辞書 |
| `bidirectionalReplacements` | `boolean` | `true` | `true` のとき、読取マスク時に「本来表記 → 代替表記」の逆変換も実施 |

**設定例**:
```json
{
  "delimiter": "_",
  "extraDelimiters": ["/"],
  "rule": "smart",
  "singleCharStyle": "no-read-mask",
  "replacements": {
    "ALT_TERM": "ORIGINAL_TERM"
  },
  "bidirectionalReplacements": true
}
```

---

## 4. CLI コマンド・オプション一覧

自動フックが掛からないシェル／パイプライン処理、行範囲の退避・移動、辞書点検用コマンドです。

### 共通の一時オーバーライドオプション
- `--delim <str>`（または `--delim=<str>`）：区切り文字を一時変更
- `--rule <smart|strict|all>`（または `--rule=<...>`）：復元規則を一時変更
- `--single <wrap|prefix|suffix|no-read-mask>`（または `--single=<...>`）：1文字語スタイルを一時変更
- `--map <from>to;...>`（または `--map=<...>`）：一時ペア置換マップを追加

### サブコマンド・モード

1. **ファイルの直接変換（アンマスク／マスク）**
   ```bash
   node .agents/anti-helper/restore.js [--mask] [共通オプション] <filepath ...>
   ```
2. **標準入力フィルタ**
   ```bash
   node .agents/anti-helper/restore.js --stdin-mask [共通オプション]
   node .agents/anti-helper/restore.js --stdin-unmask [共通オプション]
   ```
3. **行範囲の直接切り出し・移動**（AI が本文を再出力せずに安全にファイル分割・退避する用途）
   ```bash
   node .agents/anti-helper/restore.js --extract <src> <startLine>-<endLine> <dest> [--append] [--delete-source] [--raw]
   ```
   - `--append`：出力先末尾へ追記（未指定時は新規作成／上書き）
   - `--delete-source`：切り出した行範囲を元ファイルから削除（移動）
   - `--raw`：変換を行わず生テキストのまま切り出し
4. **辞書点検・未登録語チェック**
   ```bash
   node .agents/anti-helper/restore.js --check-dict
   node .agents/anti-helper/restore.js --check-dict --pattern "<regex>" <filepath ...>
   ```

---

## 5. 付録：ワークスペースの `GEMINI.md` / `AGENTS.md` 用短縮テンプレート

AI エージェントに `restore.js` の制御方法を使わせたい場合、以下をワークスペースのルールファイルへそのまま追記できます。

```markdown
## Output Guard (`restore.js`) 制御ルール
- `write_file` / `edit_file` の先頭1行目に `@0`（その1回だけ変換OFF）、`@1`（`.md`/`.txt`以外で強制ON）、`@d=<記号>`（区切り文字変更）、`@r=s|a`（規則変更）、`@m=A>B`（一時置換）をスペース区切りで指定可（保存時に行ごと自動削除）。
- `read_file` で生テキストが必要な1回だけ、パス途中に `/./` を含めて呼ぶ。
- 既存長文の行範囲退避・分割は手動丸写しせず `node .agents/anti-helper/restore.js --extract <src> <start>-<end> <dest> [--append] [--delete-source]` を使用する。
```
