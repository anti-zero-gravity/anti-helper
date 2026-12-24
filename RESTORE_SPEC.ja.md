[English](./RESTORE_SPEC.md) | **日本語**

# `restore.js` 仕様書（出力保護・復元フック & CLI リファレンス）

`.agents/anti-helper/restore.js` は、Anti Helper が各ワークスペースへ自動同期する**出力保護（保存前アンマスク）／読取保護（読取後マスク）フックおよび外部ツール非依存（Node 単体動作）の補助 CLI** です。

---

## 1. 自動フックの動作と対象スコープ

`.agents/hooks.json` により、以下のツール呼び出しで自動起動します。

| フック種別 | 対象ツール | 動作 |
|:---|:---|:---|
| `PreToolUse` (`--hook-overwrite`) | `write_file`, `edit_file` | 書き込み内容からマスク用区切り文字を**メモリ上で復元（アンマスク）**してからディスクへ保存する |
| `PostToolUse` (`--hook-read-mask`) | `read_file` | 読み取ったテキストへ登録語句のマスクを付与して AI へ返す |

- **既定の対象ファイル**: ワークスペース配下、および Antigravity セッションアーティファクト（`~/.gemini/antigravity/brain/<id>/` 等）配下の `.md` / `.txt` ファイル。
- **常時除外パス**: `.agents/`、`.agent/`、`.system_generated/` 配下は設定・システムファイル保護のためアンマスク／読取マスク対象外（ただし `.agents/` 配下の `.md` / `.txt` に誤って先頭 `@0` 行が付与された場合はその行のみ自動除去。`.agents/anti-helper/words.json` への書き込み時は混入した区切り文字の除去・正規化のみ実施）。
- **復元規則**: `words.json` 登録語句の復元に加え、1文字囲み（`_X_`）・数値単位（`3_章` 等、ファイル拡張子は除外）・非ASCII文字間の区切り文字を自動復元します。

### オーケストレーター（指揮 ― 実行）およびサブエージェント連携時の安全性

1. **指揮・通信ツールへの非干渉**: フックは `write_file` / `edit_file` / `read_file` のみに限定され、`exit_plan_mode` や `invoke_subagent` / `send_message` には割り込みません。
2. **ステートレス変換**: ディスク上の実ファイルは常に区切り文字のない平文に保たれ、メモリ上の引数・返り値のみを変換するため、並列サブエージェントや中断・再起動でも競合や状態残留が起きません。
3. **指揮 ↔ 実行間の `Target` 照合ズレ自動吸収**: 指揮 AI が `read_file` で見たマスク済み文字列（例：`共_起_語`）を実行モデルがそのまま `edit_file` の `Target` に渡しても（平文で渡しても）、保存前に両方アンマスクして照合します。
4. **保護パス編集時の `@0` 自動吸収**: 実行モデルが `.agents/*.md` 等の保護対象ファイルに誤って先頭 `@0` を付与しても、本文は素通しのまま先頭の `@0` 行のみを自動除去します。

---

## 2. 1step インライン制御（ステートレス操作）

設定ファイルを書き換えず、**その1回のツール呼び出し（1 step）だけ**変換をスキップできます。途中でクォータ枯渇や再起動が起きても OFF 状態が残留しません。

### 2-1. `write_file` / `edit_file` の 1step OFF（`@0`）

- `Content` または `Replacement`（`Edits` 配列では各要素の `Replacement`）の**先頭1行目**に `@0` と記述すると、その1回だけアンマスク変換を **完全 OFF（素通し）** にします（保存前に `@0` の行自体は自動削除されます）。
- `edit_file` では `Replacement` 先頭に `@0` を置くだけで `Target` / `Replacement` の両方が素通しになります（空文字置換による削除時は `"@0"` 単体指定に対応）。

### 2-2. `read_file` の 1step 素通し読取（`/./`）

- `Path` 引数の途中にカレントディレクトリ表記 **`/./`**（または **`\.\`**）を含めて `read_file` を呼ぶと、その1回だけ読取マスクをスキップして生テキストを取得できます（例：`chapters/./ep01.md`）。

---

## 3. 設定ファイル（`.agents/anti-helper/anti_helper.config.json`）

拡張機能 UI の区切り文字設定と自動同期されます。

```json
{
  "delimiter": "_"
}
```

- `delimiter`（既定 `"_"`）：マスク・復元に用いる区切り文字。

---

## 4. CLI コマンド一覧（Node 単体動作・外部コマンド非依存）

自動フックが掛からないシェル／パイプライン処理、行範囲の退避・移動、辞書点検用コマンドです。`rg` や Git Bash（`sed` 等）がない標準の Windows / macOS / Linux 環境でも Node 単体で動作します。

1. **標準入力のマスク**（検索コマンド等の出力保護）
   ```bash
   <任意のコマンド> | node .agents/anti-helper/restore.js --stdin-mask
   ```
2. **行範囲の直接切り出し・移動**（AI が本文を再出力せずに安全にファイル分割・退避する用途）
   ```bash
   node .agents/anti-helper/restore.js --extract <src> <startLine>-<endLine> <dest> [--append] [--delete-source] [--raw]
   ```
   - `--append`：出力先末尾へ追記（未指定時は新規作成／上書き）
   - `--delete-source`：切り出した行範囲を元ファイルから削除（移動）
   - `--raw`：アンマスク変換を行わず生テキストのまま切り出し
3. **辞書点検・未登録語チェック**
   ```bash
   node .agents/anti-helper/restore.js --check-dict
   node .agents/anti-helper/restore.js --check-dict --pattern "<regex>" <filepath ...>
   ```
4. **ファイルの直接アンマスク復元**
   ```bash
   node .agents/anti-helper/restore.js <filepath ...>
   ```

---

## 5. 付録：ワークスペースの `GEMINI.md` / `AGENTS.md` 用短縮テンプレート

```markdown
## Output Guard (`restore.js`) 制御ルール
- `write_file` / `edit_file` の先頭1行目に `@0` を置くと、その1回だけ変換OFFで素通し保存される（`@0` 行は保存時に自動削除）。
- `read_file` で生テキスト確認が必要な1回だけ、パス途中に `/./` を含めて呼ぶ。
- 既存長文の行範囲退避・分割は手動丸写しせず `node .agents/anti-helper/restore.js --extract <src> <start>-<end> <dest> [--append] [--delete-source]` を使用する。
```
