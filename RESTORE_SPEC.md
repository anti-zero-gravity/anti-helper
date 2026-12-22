**English** | [日本語](./RESTORE_SPEC.ja.md)

# `restore.js` Specification (Output Guard Hook & CLI Reference)

`.agents/anti-helper/restore.js` is the **output guard (pre-save unmask) / read guard (post-read mask) hook and helper CLI engine** automatically synced to each workspace by Anti Helper.  
It runs automatically in the background during normal use; this document serves as a reference for AI agents and power users who need per-operation overrides, persistent configuration, or CLI utilities.

---

## 1. Automatic Hook Behavior & Scope

Configured via `.agents/hooks.json`:

| Hook Event | Target Tools | Behavior |
|:---|:---|:---|
| `PreToolUse` (`--hook-overwrite`) | `write_file`, `edit_file` | Strips mask delimiters **in memory** (unmasks) before writing clean text to disk |
| `PostToolUse` (`--hook-read-mask`) | `read_file` | Applies mask delimiters to registered words in the returned text |

- **Default target files**: `.md` and `.txt` files inside the workspace and Antigravity session artifacts (`~/.gemini/antigravity/brain/<id>/`, etc.).
- **Always excluded**: `.agents/`, `.agent/`, and `.system_generated/` are excluded to protect configuration and system files (writing to `.agents/anti-helper/words.json` only strips accidentally mixed delimiters and normalizes the list).

---

## 2. Stateless One-Step Inline Controls

Control conversion behavior for **a single tool call (1 step)** without modifying any config file—so an interrupted session or server restart never leaves protection turned off.

### 2-1. `write_file` / `edit_file` First-Line Directives

Place on the **first line** of `Content` or `Replacement` (for `Edits`, the first line of each element's `Replacement`). The directive line itself is stripped automatically before saving.

| Directive | Description |
|:---|:---|
| `@0` | **Disable** conversion completely for this step. In `edit_file`, placing `@0` on `Replacement` passes both `Target` and `Replacement` through unchanged (`"@0"` alone supports empty-string deletion) |
| `@1` | **Force-enable** conversion for non-`.md`/`.txt` files (e.g., `.json`, `.js`, `.py`) for this step |
| `@d=<sym>` | Temporarily override the delimiter (multi-character delimiters like `::` supported; `edit_file` `Target` recognizes both default and overridden delimiters) |
| `@r=<rule>` | Temporarily switch restore rule: `s` / `strict` (dictionary & map only), `a` / `all` (strip all delimiters); defaults to `smart` |
| `@s=<style>` | Temporarily set single-character style: `wrap` / `prefix` / `suffix` / `no-read-mask` |
| `@m=<map>` | One-step alias/placeholder replacement map (e.g., `@m=ALT1>ORIG1;ALT2>ORIG2`; supports `=>`, `>`, or `:`) |

- **Combined directives**: Separate with spaces on a single line (e.g., `@1 @d=/ @r=s`).
- Does not interfere with normal syntax starting with `@` (such as Python `@decorator`).

### 2-2. One-Step Raw Read in `read_file`

- Including a current-directory segment **`/./`** (or **`\.\`**) inside the `Path` argument skips post-read masking for that single call and returns raw text (e.g., `chapters/./ep01.md`).

---

## 3. Persistent Configuration (`.agents/anti-helper/anti_helper.config.json`)

In addition to `delimiter` (synced with the extension UI), the following optional keys are supported and preserved across UI updates:

| Key | Type | Default | Description |
|:---|:---|:---|:---|
| `delimiter` | `string` | `"_"` | Primary delimiter synced with the extension UI (1 char) |
| `delimiterOverride` | `string` | *(unset)* | Primary delimiter taking precedence over UI sync (supports multi-character strings) |
| `extraDelimiters` | `string[]` | `[]` | Additional delimiters to restore simultaneously (e.g., `["/", "・"]`) |
| `rule` | `string` | `"smart"` | Restore rule: `"smart"` (default) / `"strict"` / `"all"` |
| `singleCharStyle` | `string` | `"wrap"` | Single-character masking style: `"wrap"` / `"prefix"` / `"suffix"` / `"no-read-mask"` (avoids partial matches inside compound words on read) |
| `replacements` | `object` | `{}` | Permanent `{ "alias": "original" }` replacement map |
| `bidirectionalReplacements` | `boolean` | `true` | When `true`, also converts `"original" -> "alias"` during read-masking |

**Example**:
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

## 4. CLI Commands & Options

For shell/pipeline processing outside automatic hooks, line-range extraction, and dictionary auditing.

### Common Temporary Override Flags
- `--delim <str>` (or `--delim=<str>`): Temporarily override delimiter
- `--rule <smart|strict|all>` (or `--rule=<...>`): Temporarily override restore rule
- `--single <wrap|prefix|suffix|no-read-mask>` (or `--single=<...>`): Temporarily override single-char style
- `--map <from>to;...>` (or `--map=<...>`): Add temporary replacement pairs

### Modes

1. **Direct File Conversion (Unmask / Mask)**
   ```bash
   node .agents/anti-helper/restore.js [--mask] [common options] <filepath ...>
   ```
2. **Stdin Filter**
   ```bash
   node .agents/anti-helper/restore.js --stdin-mask [common options]
   node .agents/anti-helper/restore.js --stdin-unmask [common options]
   ```
3. **Direct Line-Range Extraction / Move** (lets agents split or move sections without rewriting text)
   ```bash
   node .agents/anti-helper/restore.js --extract <src> <startLine>-<endLine> <dest> [--append] [--delete-source] [--raw]
   ```
   - `--append`: Append to destination file instead of overwriting
   - `--delete-source`: Remove extracted lines from the source file (move)
   - `--raw`: Extract raw lines without conversion
4. **Dictionary Audit & Pattern Check**
   ```bash
   node .agents/anti-helper/restore.js --check-dict
   node .agents/anti-helper/restore.js --check-dict --pattern "<regex>" <filepath ...>
   ```

---

## 5. Appendix: Short Snippet for Workspace `GEMINI.md` / `AGENTS.md`

To let your AI agent use these controls automatically, you can add the following snippet to your workspace rules:

```markdown
## Output Guard (`restore.js`) Controls
- On the first line of `write_file` / `edit_file` (`Content` or `Replacement`), you may specify space-separated 1-step directives: `@0` (disable), `@1` (force-enable for non-`.md`/`.txt`), `@d=<sym>` (delimiter), `@r=s|a` (rule), `@m=A>B` (temp map). The directive line is removed automatically before saving.
- For a single raw `read_file`, include `/./` inside the path.
- To move/split line ranges without rewriting content, run `node .agents/anti-helper/restore.js --extract <src> <start>-<end> <dest> [--append] [--delete-source]`.
```
