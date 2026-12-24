[English](README.md) | [日本語](README.ja.md)

---

# Anti Helper

An all-in-one utility extension for Antigravity IDE (v1.0.8).

![Anti Helper Panel Overview](./clip.jpg)

---

## Key Features

- **Status Bar (Quota Bar / `❓`)**:
  - When connected, displays Gemini / Claude quota remaining bars directly in the status bar.
  - Hover to pop up the detailed usage window (click elsewhere or click the window itself to close), and right-click to open the bar color picker.
  - Click to toggle the integrated floating panel (Token History & Settings); clicking outside closes it.
  - `❓` is shown when debug mode (`--remote-debugging-port=9222`) is not connected. Clicking it opens the settings panel with a one-click copy button for the IDE launch shortcut string including the debug port option.
- **Token History Graph (Logarithmic Scale `2k`–`100k`)**:
  - Cache tokens are always plotted at `1/20` scale, with toggles for `Interval` (real-time axis plotting one bar per API response with drag scrolling, vs. per-turn totals in normal mode) and `Tokens` / `Cost` (output `×5`).
  - Overflow values wrap from the bottom using a two-stage centered highlight line (40% → 80%).
  - Shows duration labels per cache-warm interval (starting a new interval whenever a response's cache read drops to `0` or below half of the previous call).
  - Hovering a bar pops up details including the user prompt text; clicking opens the full prompt viewer (attached images/files can be opened directly in the default viewer).
  - *If the token history appears out of sync with the current thread, switching the UI language (`日本語` / `English`) forces a reload.*
- **Chat Composer Slim Split Bar**:
  - Left 15%: instant view, add, and delete for `.agents/anti-helper/words.json` (masked-word list, with a quick open-file icon).
  - Center 70%: 3-level display of agent internal reasoning (`thinking`). In Japanese UI mode, thinking logs are automatically translated using a free translation API (the translation cache is stored alongside your chat history so deleting a conversation removes it automatically; translation may be skipped or delayed if the free API's rate limit is reached).
  - Right 15%: **Gemini Desktop App Send Toggle**. When active, messages are sent to the running Gemini Desktop App instead of the IDE with Input Guard applied (dragged file references and line numbers are passed through as-is; attachments outside the input box such as images cannot be forwarded, though the app is notified that attachments were present).
    - On the first send, a **Send Initial Context** dialog lets you choose which settings to include (**Ctrl+Click** to reset, resend updated settings, or fully disconnect):
      1. **MCP**: runs selected MCP servers through a persistent IDE bridge for fast calls without approval prompts (heavy calls over `10s` switch to async automatically).
      2. **Workspace Local Settings** (shared by reference): workspace skills and rules.
      3. **Global Settings** (copied by content): IDE-wide global skills and rules.
         - **Global Skill Tip**: Without extra instructions, the IDE creates global skills and their scripts inside its own hidden settings folder, which Gemini App cannot read. To share them with Gemini App, place only the script files inside a connected folder and call them from the skill (you can ask Antigravity IDE to migrate existing skills and add a rule for future ones). For tools that read internal IDE logs or need external network access without prompts, wrap them as an **MCP server** so they run smoothly through the persistent bridge.
  - **Side Question (Side Chat) behavior**: The Gemini Desktop App send toggle and Input/Output Guard settings are shared with the main chat. Thinking translation and display apply only to the main chat.
- **Auto-Mask on Send (Input Guard), Output Hook Management & Cache Keepalive Timer**:
  - **Input Guard** automatically inserts delimiters into registered terms before sending chat messages, while **Output Guard** strips delimiters **in memory** before writing clean text directly to disk (`write_file` / `edit_file`) and automatically masks registered terms when reading files back (`read_file`).
  - **Cache Keepalive Timer**: Defaults to `280` seconds (accepts up to 4 digits) to beat the ~5-minute inactivity disconnect during peak server hours. When the timer expires with no user input, it automatically sends `"Reply OK"` and resets to `0s` to keep your prompt cache warm even while unattended (also runs independently on Side Question panes within the same window).

---

## Quick Visual Guide (Reading the Panel)

Using the screenshot (`clip.jpg`) above as a practical walkthrough:

- **Spotting Quota Burn Rate & Server Round-Trips**:
  - In the default view (`Interval` ON + `Cost` mode), bars reflect effective token cost weights: **Cache = `1/20`**, **Input = `×1`**, and **Output = `×5`**.
  - Axis labels (`15`, `25`, `30`...) indicate **turn numbers** (e.g., writing fiction with Carbon up through Turn 19). **Gaps** mark turn boundaries, while the **thickness (bar count) of each cluster** shows how many server round-trips occurred within that single turn (e.g., Turn 15 made 1 call, Turn 16 made 6 calls, and the next turn made 20+ calls at a glance).
  - Hovering over a specific bar—such as the **4th bar of Turn 29** shown in the screenshot—reveals the exact step-level context (e.g., writing out the guide file on Step 4 of Turn 29's prompt).
- **Knowing When to Run `/compact`**:
  - Watching the blue cache bars climb as you work makes it immediately obvious when running `/compact` at a task break will save tokens.

---

## Token History Graph: Modes & How to Read

### 1. Horizontal Axis Modes (Normal vs. `Interval`)

| Mode | What Each Bar Represents | Best For |
| --- | --- | --- |
| **`Interval` (Timeline) Mode**<br>(`Interval` ON, default) | **1 individual API response (`PLANNER_RESPONSE`)**<br>(spaced between turns by actual elapsed time with drag scrolling) | Tracking monotonic cache growth, tool-call cadence, and exact cache-expiry timing |
| **Normal (Turn) Mode**<br>(`Interval` OFF) | **Total for 1 user turn**<br>(sums all tool-call round-trips / API responses within that prompt, no time gaps) | Seeing total token and cost consumption per user instruction |

*`Interval` is an **independent ON/OFF toggle (ON by default)** separate from `Tokens` / `Cost`. When ON, each turn is **split into individual API response steps**; click `Interval` to turn it OFF whenever you want **gapless per-turn totals** in either `Tokens` or `Cost` mode.*

### 2. Vertical Axis Modes (`Tokens` vs. `Cost`)

Both modes use a logarithmic Y-axis (`2k`–`100k`). For readability, cache read tokens (blue) are **always scaled at `1/20` in both modes**.

| Mode | Green (New Input) | Blue (Cache Read) | Red (Output) | Purpose |
| --- | --- | --- | --- | --- |
| **`Tokens`** | `×1` | `1/20` | `×1` | Compare raw token volume balance |
| **`Cost`** (default) | `×1` | `1/20` | **`×5`** | Approximate effective API cost weighting |

*When a shorter bar is drawn behind a taller bar, a glowing edge line marks its top position.*

### 3. Visual Elements & Interactions

- **Two-Stage Overflow Wrapping (above `100k`)**:
  - Values exceeding `100k` wrap from the bottom as a centered **40%-width highlight bar**.
  - Values exceeding `200k` wrap a second time as a brighter **80%-width highlight bar**.
- **Cache-Warm Intervals & Duration**:
  - Whenever an API response's cache read drops to `0` or below half of the previous response (e.g., cache timeout, server restart, or context compaction), a new interval begins with its elapsed duration shown along the top.
- **Hover & Click**:
  - **Bar Hover**: Displays a popup with timestamp, index (`#turn-call` in `Interval` mode), exact token counts (`C / In / Out`), model name, and a preview of the user prompt text.
  - **Bar Click**: Toggles the full prompt viewer (including attached image thumbnails).
  - **Gap / Bottom-Tick Hover**: Pops up interval and model info.

---

## Installation

1. Download the latest `anti-helper-x.x.x.vsix` from the [Releases](https://github.com/anti-zero-gravity/anti-helper/releases) page (no extraction needed).
2. Open the **Extensions** view (`Ctrl+Shift+X`) in Antigravity IDE.
3. Click the `...` menu at the top-right of the Extensions panel, choose **Install from VSIX...**, and select the downloaded `.vsix` file.
4. Reload or restart the IDE (with `--remote-debugging-port=9222` if using chat composer features).

---

## Prerequisites

To use features integrated with the chat composer (keepalive timer, Input Guard, slim split bar, and floating panel), launch the IDE with `--remote-debugging-port=9222`. You can copy the launch shortcut string with one click from the panel opened via `❓` in the status bar.

The **Gemini Desktop App Send** feature requires no extra ports or launch flags on the Gemini Desktop App—simply keep the app running (works in both Japanese and English environments).

---

## Build Instructions

```bash
npx @vscode/vsce package
```

---

## Settings & Managed Files

- **`.agents/anti-helper/words.json`**: Target masked-word list (editing it directly immediately applies to both Input Guard and Output Guard).
- **`.agents/anti-helper/anti_helper.config.json`**: Delimiter setting (`"delimiter"`, automatically synced with the extension UI).
- All other managed files (input/output hooks and Gemini App / MCP timeout settings) are generated and managed automatically inside your workspace—no manual path management is required. Whenever you want to inspect or customize them directly, simply ask Antigravity IDE.
- For one-step bypass controls (`@0` on line 1 / `/./` in paths) and zero-dependency Node CLI utilities (`--stdin-mask` / `--extract` / `--check-dict`) of the output/read guard hook (`restore.js`), see [RESTORE_SPEC.md](./RESTORE_SPEC.md).

### Replacement Filter Safety (Orchestrator & Subagent Ready)

1. **No interference with AI coordination**: Filtering runs only when reading or saving files, never disrupting plan handoffs or messages between a planner AI and executor / subagent models.
2. **Zero file conflicts or leftover masks**: Conversion happens purely in memory while files on disk always stay in clean plain text—so parallel agents, quota stops, or restarts never leave corrupted or half-masked files behind.
3. **Automatic masked/plain matching across AIs**: Even if a planner AI quotes masked text (e.g., `co_term` / `共_起_語`) and an executor AI uses it directly when editing (or uses plain text), the save hook aligns both automatically to prevent match errors.
4. **Clean handling on protected rule files**: If an AI unnecessarily prepends the one-time disable marker (`@0`) when editing protected configuration Markdown files, only that header line is stripped while keeping the file contents intact.

---

## Changelog

- **v1.0.8**: Streamlined the output/read replacement filter (`restore.js`) around KISS / DRY / YAGNI—removing unused experimental options from v1.0.7's Orchestrator/subagent filter trial while keeping the proven core hooks, 1-step bypasses, and zero-dependency Node CLI helpers. Also compressed the public rule template (`doc/agents_md_guide.md`) by ~50% to reduce per-turn prompt token usage.
- **v1.0.7**: Added 1-step bypass controls, helper CLI utilities, and `RESTORE_SPEC` documentation to `restore.js`.
- **v1.0.6**: Added per-workspace memory for the Gemini Desktop App initial context dialog and fixed sender issues.
- **v1.0.5**: Added Gemini Desktop App send toggle and persistent MCP bridge integration.

---

## License

MIT License.
