[English](README.md) | [日本語](README.ja.md)

---

# Anti Helper

An all-in-one utility extension for Antigravity IDE (v1.0.3).

![Anti Helper Panel Overview](./clip.png)

---

## Key Features

- **Status Bar Connection Indicator (`⭕` / `❓`) & Usage Hover**:
  - Hover over `⭕` (connected) to show a popup with Gemini / Claude quota remaining bars (thick Weekly bar + 40%-height centered 5h highlight line) that stays visible until you click elsewhere.
  - `❓` is shown when debug mode (`--remote-debugging-port=9222`) is not connected. Clicking it opens the settings panel with a one-click copy button for the IDE launch shortcut string including the debug port option.
  - When connected, clicking toggles the integrated floating panel (Token History, Usage, and Settings); clicking outside automatically closes it.
- **Token History Graph (Logarithmic Scale `2k`–`100k`)**:
  - Cache tokens are always plotted at `1/20` scale, with toggles for `Interval` (real-time axis plotting one bar per API response with drag scrolling, vs. per-turn totals in normal mode) and `Tokens` / `Cost` (output `×5`).
  - Overflow values wrap from the bottom using a two-stage centered highlight line (40% → 80%).
  - Alternating shaded bands with duration labels for cache-warm intervals (starting a new interval whenever a response's cache read drops to `0` or below half of the previous call), and AI model names on bottom-tick hover.
  - Hovering a bar shows a popup with timestamp, token breakdown, and the user prompt text (clicking opens the full prompt viewer).
- **Real-Time Quota Fetching**:
  - Automatically fetches Gemini / Claude Weekly and 5h remaining quotas via local RPC from the Antigravity backend process (`agy` / `language_server`).
- **Chat Composer Slim Split Bar**:
  - Left 15%: instant view, add, and delete for `.agents/anti-helper/words.json` (with a quick open-file icon).
  - Right 85%: 3-level display of agent internal reasoning (`thinking`). In Japanese UI mode, thinking logs are automatically translated using a free translation API (the translation cache is stored in the same `brain` folder as the chat log, so deleting a conversation normally removes the cache along with the folder; translation may be skipped or delayed if the free API's usage or rate limit is reached).
- **Auto-Mask on Send (Input Guard), Output Hook Management & Cache Keepalive Timer**:
  - Workspace management files are consolidated under `.agents/anti-helper/` (synced with `.agents/hooks.json`).
  - **Input Guard** automatically inserts delimiters into registered terms before sending chat messages, while **Output Guard** (`PreToolUse` hook) strips delimiters **in memory** before writing clean text directly to disk rather than rewriting files afterward.
  - **Cache Keepalive Timer**: Defaults to `280` seconds (accepts up to 4 digits) to beat the ~5-minute inactivity disconnect during peak server hours. When the timer expires with no user input, it automatically sends `"Reply OK"` and resets to `0s` to keep your prompt cache warm even while unattended (includes toggles for in-composer timer display and tick-tock audio alerts near expiry).
  - Top bar controls also provide delimiter selection, one-click debug-port launch shortcut copy, send-key switching (`Ctrl+Enter` / `Enter`), and `JA / EN` toggle (zero-quota internal thinking translation via free API).

---

## Quick Visual Guide (Reading the Panel)

Using the screenshot (`clip.png`) above as a practical walkthrough:

- **Spotting Quota Burn Rate & Server Round-Trips**:
  - In the default view (`Interval` ON + `Cost` mode), bars reflect effective token cost weights: **Cache = `1/20`**, **Input = `×1`**, and **Output = `×5`**.
  - Axis labels (`15`, `25`, `30`...) indicate **turn numbers** (e.g., writing fiction with Carbon up through Turn 19). **Gaps** mark turn boundaries, while the **thickness (bar count) of each cluster** shows how many server round-trips occurred within that single turn (e.g., Turn 15 made 1 call, Turn 16 made 6 calls, and the next turn made 20+ calls at a glance).
  - Hovering over a specific bar—such as the **4th bar of Turn 29** shown in the screenshot—reveals the exact step-level context (e.g., writing out the guide file on Step 4 of Turn 29's prompt).
- **Knowing When to Run `/compact`**:
  - Watching the blue cache bars climb across chapters makes it immediately obvious when running `/compact` at a chapter break will save tokens.
- **Bottom Horizontal Quota Bars**:
  - On the left green bar, the **thick band shows Weekly Quota** and the **thin centered line shows 5-Hour Quota**; the **orange bar on the right shows Claude Quota**.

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
- **Alternating Background Bands (Cache-Warm Intervals) & Duration**:
  - Whenever an API response's cache read drops to `0` or below half of the previous response (e.g., cache timeout, server restart, or context compaction), the background band switches color to mark a new cache interval.
  - The elapsed duration of each cache interval is shown along the top of the band.
- **Bottom Model Strip**:
  - Color-coded by AI model family; hover over the strip to view the exact model name.
- **Bar Hover & Click**:
  - **Hover**: Displays a popup with timestamp, index (`#turn-call` in `Interval` mode), exact token counts (`C / In / Out`), model name, and a preview of the user prompt text.
  - **Click**: Toggles the full prompt viewer (including attached image thumbnails).

---

## Installation

1. Download the latest `anti-helper-x.x.x.vsix` from the [Releases](https://github.com/anti-zero-gravity/anti-helper/releases) page (no extraction needed).
2. Open the **Extensions** view (`Ctrl+Shift+X`) in Antigravity IDE.
3. Click the `...` menu at the top-right of the Extensions panel, choose **Install from VSIX...**, and select the downloaded `.vsix` file.
4. Reload or restart the IDE (with `--remote-debugging-port=9222` if using chat composer features).

---

## Prerequisites

To use features integrated with the chat composer (keepalive timer, Input Guard, slim split bar, and floating panel), launch the IDE with `--remote-debugging-port=9222`. You can copy the launch shortcut string with one click from the panel opened via `❓` in the status bar.

---

## Build Instructions

```bash
npx @vscode/vsce package
```

---

## Workspace Files & Hooks

Useful in creative writing, translation, or research workflows when you want to avoid transmitting specific terms verbatim or mask sensitive project terms.

- `.agents/anti-helper/words.json`: Target term list for delimiter masking (appending terms immediately applies to both Input Guard and hooks).
- `.agents/anti-helper/anti_helper.config.json`: Delimiter configuration (`{ "delimiter": "_" }`; inserted between characters for 2+ char terms as `a_b_c`, and wrapped on both sides for 1-char terms as `_x_`).
- `.agents/hooks.json` / `.agents/anti-helper/restore.js`: Transparently handles delimiter masking on `read_file` (`PostToolUse`) and unmasking on `write_file` / `edit_file` (`PreToolUse`), so no manual delimiter conversion is required.

---

## License

MIT License.
