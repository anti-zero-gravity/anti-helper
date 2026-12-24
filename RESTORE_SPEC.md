**English** | [日本語](./RESTORE_SPEC.ja.md)

# `restore.js` Specification (Output Guard Hook & CLI Reference)

`.agents/anti-helper/restore.js` is the **output guard (pre-save unmask) / read guard (post-read mask) hook and zero-dependency Node CLI utility** automatically synced to each workspace by Anti Helper.

---

## 1. Automatic Hook Behavior & Scope

Configured via `.agents/hooks.json`:

| Hook Event | Target Tools | Behavior |
|:---|:---|:---|
| `PreToolUse` (`--hook-overwrite`) | `write_file`, `edit_file` | Strips mask delimiters **in memory** (unmasks) before writing clean text to disk |
| `PostToolUse` (`--hook-read-mask`) | `read_file` | Applies mask delimiters to registered words in the returned text |

- **Default target files**: `.md` and `.txt` files inside the workspace and Antigravity session artifacts (`~/.gemini/antigravity/brain/<id>/`, etc.).
- **Always excluded**: `.agents/`, `.agent/`, and `.system_generated/` are excluded to protect configuration and system files (if a leading `@0` line is accidentally placed when editing `.md`/`.txt` under `.agents/`, only that `@0` line is stripped; writing to `.agents/anti-helper/words.json` only strips mixed-in delimiters and normalizes the list).
- **Restore rule**: Restores registered words from `words.json`, plus wrapped single CJK characters (`_X_`), numeric units (e.g., `3_章`, excluding file extensions), and delimiters between non-ASCII characters.

### Safety in Orchestrator (Planner–Executor) & Subagent Workflows

1. **Zero interference with orchestration & messaging tools**: Hooks match only `write_file`, `edit_file`, and `read_file`, never intercepting `exit_plan_mode`, `invoke_subagent`, or `send_message`.
2. **Stateless in-memory conversion**: Files on disk always remain in clean plain text while only in-memory arguments/results are transformed, preventing race conditions or leftover masked states across parallel subagents or interruptions.
3. **Automatic `Target` alignment across Planner ↔ Executor**: Whether an executor passes masked text quoted from `read_file` (e.g., `共_起_語`) or plain text in `edit_file` `Target`, both `Target` and `Replacement` are unmasked before matching.
4. **Safe `@0` header absorption on protected paths**: If an executor unnecessarily prepends `@0` when editing protected `.agents/*.md` files, only the leading `@0` line is stripped while leaving the body untouched.

---

## 2. Stateless One-Step Inline Controls

Bypass conversion for **a single tool call (1 step)** without modifying any config file—so an interrupted session or server restart never leaves protection turned off.

### 2-1. One-Step Disable in `write_file` / `edit_file` (`@0`)

- Placing `@0` on the **first line** of `Content` or `Replacement` (for `Edits`, each element's `Replacement`) **disables** unmasking for that single call. The `@0` line itself is removed automatically before saving.
- In `edit_file`, placing `@0` on `Replacement` passes both `Target` and `Replacement` through unchanged (`"@0"` alone supports empty-string deletion).

### 2-2. One-Step Raw Read in `read_file` (`/./`)

- Including a current-directory segment **`/./`** (or **`\.\`**) inside the `Path` argument skips post-read masking for that single call and returns raw text (e.g., `chapters/./ep01.md`).

---

## 3. Configuration (`.agents/anti-helper/anti_helper.config.json`)

Automatically synced with the delimiter setting in the extension UI:

```json
{
  "delimiter": "_"
}
```

- `delimiter` (default `"_"`): Delimiter character used for masking and unmasking.

---

## 4. CLI Commands (Pure Node.js, Zero External Shell Dependencies)

For pipeline masking outside automatic hooks, line-range extraction/moves, and dictionary auditing—works out of the box on Windows, macOS, and Linux without requiring `rg` or Git Bash (`sed`).

1. **Stdin Mask Filter**
   ```bash
   <any-command> | node .agents/anti-helper/restore.js --stdin-mask
   ```
2. **Direct Line-Range Extraction / Move** (lets agents split or move sections without rewriting text)
   ```bash
   node .agents/anti-helper/restore.js --extract <src> <startLine>-<endLine> <dest> [--append] [--delete-source] [--raw]
   ```
   - `--append`: Append to destination file instead of overwriting
   - `--delete-source`: Remove extracted lines from the source file (move)
   - `--raw`: Extract raw lines without unmasking
3. **Dictionary Audit & Pattern Check**
   ```bash
   node .agents/anti-helper/restore.js --check-dict
   node .agents/anti-helper/restore.js --check-dict --pattern "<regex>" <filepath ...>
   ```
4. **Direct File Unmasking**
   ```bash
   node .agents/anti-helper/restore.js <filepath ...>
   ```

---

## 5. Appendix: Short Snippet for Workspace `GEMINI.md` / `AGENTS.md`

```markdown
## Output Guard (`restore.js`) Controls
- Place `@0` on the first line of `write_file` / `edit_file` (`Content` or `Replacement`) to disable unmasking for that single call (the `@0` line is removed automatically before saving).
- For a single raw `read_file`, include `/./` inside the path.
- To move/split line ranges without rewriting content, run `node .agents/anti-helper/restore.js --extract <src> <start>-<end> <dest> [--append] [--delete-source]`.
```
