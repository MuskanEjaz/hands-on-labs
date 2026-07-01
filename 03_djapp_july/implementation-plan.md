# Phase 4 Implementation Plan

## Top-Level Overview

Phase 4 adds four DJ-feel features to the existing Phase 3 two-deck mixer:

1. **Varispeed tempo** — a per-deck TEMPO knob that scales the playback rate (and pitch) up/down in the range 50%–150% (0.5×–1.5×). The `tempo` field already exists in `DeckState` and `buildDeckSignal` already multiplies `incPerSample` by it. The work is: wire a UI knob to `setTempo` and add the missing reducer action + hook method.

2. **Manual loop** — the user sets a loop-in and loop-out point at the current playhead, then toggles the loop on/off. While active, the transport wraps inside `[loopIn, loopOut)` using a floored-modulo built from Elementary nodes (as described in SPEC §6). Exiting the loop re-bases the transport so playback continues from the current spot rather than the run-on phase.

3. **In-mix cue point** — the user stamps a single normalized position ("Cue"). Pressing "⏮ Cue" seeks back to that point. The cue point (and loop markers) are drawn as colour-coded vertical lines on the waveform canvas.

4. **Waveform markers** — coloured vertical lines for the cue point (yellow) and loop in/out (green/orange), plus a translucent loop-region overlay, drawn directly on the existing canvas in `Waveform.tsx`.

The SPEC images confirm the final UI layout: a TEMPO knob in `DeckControls`, and a row of transport buttons (Set Cue / ⏮ Cue / Loop In / Loop Out / ⊙ Loop ON) below the waveform in `DeckPanel`.

No new files are required. All changes land in the existing files: `deck.ts`, `useDeck.ts`, `DeckPanel.tsx`, `DeckControls.tsx`, `Waveform.tsx`, and `index.css`. `App.tsx` requires no changes.

---

## Sub-Tasks

### Sub-Task 1 — Extend `DeckState` and the audio graph for tempo + loop

**Intent**
Add the new state fields (`loopIn`, `loopOut`, `loopActive`, `cueNorm`) to `DeckState` and wire them into `buildDeckSignal` in `deck.ts`. This is the DSP heart of Phase 4; everything else is UI on top of it.

**Expected Outcomes**
- `DeckState` carries `loopIn: number`, `loopOut: number`, `loopActive: boolean`, `cueNorm: number | null`.
- `buildDeckSignal` implements the floored-mod loop wrap: when `loopActive` is true, position is clamped to `[loopIn, loopOut)` using `el.add(loopIn, el.mod(el.sub(rawPos, loopIn), el.sub(loopOut, loopIn)))`. Uses Elementary's `el.select` to switch between the looping and non-looping position signals based on a const flag.
- The SPEC-described loop exit re-base (so playback continues from the current position instead of the stale accumulator phase) is handled in the reducer: when loopActive toggles off, the current playhead position becomes the new `baseNorm` and `seekGen` is bumped.
- Tempo already compiles correctly because `incPerSample = s.tempo / (totalFrames - 1)` is already in place.

**Todo List**
1. In `DeckState` interface add: `loopIn: number`, `loopOut: number`, `loopActive: boolean`, `cueNorm: number | null`.
2. In `initialDeckState` set: `loopIn: 0`, `loopOut: 1`, `loopActive: false`, `cueNorm: null`.
3. In the LOAD case of the reducer (Sub-Task 2), reset all new fields to their initial values.
4. In `buildDeckSignal`, after computing `rawPosition = el.add(base, el.accum(inc, seekTrig))`, compute the looped position:
   - `loopInC = el.const({ key: \`${id}_loopIn\`, value: s.loopIn })`
   - `loopLenC = el.const({ key: \`${id}_loopLen\`, value: Math.max(1e-9, s.loopOut - s.loopIn) })`
   - `loopPos = el.add(loopInC, el.mod(el.sub(rawPosition, loopInC), loopLenC))`
   - `loopFlag = el.const({ key: \`${id}_loopFlag\`, value: s.loopActive ? 1 : 0 })`
   - `position = el.select(loopFlag, loopPos, rawPosition)`
5. Replace the previous bare `position` with this `el.select`-gated version throughout the rest of `buildDeckSignal` (table reads + snapshot).

**Relevant Context**
- [`src/deck.ts`](src/deck.ts) — `DeckState`, `initialDeckState`, `buildDeckSignal`
- SPEC §6: "Looping wraps the phase into [loopIn, loopOut) with a floored modulo (`x − len·floor(x/len)`), because `el.mod` is `fmod`... Loop exit re-bases the transport in JS."
- Elementary `el.select(gate, onTrue, onFalse)` is the right primitive to toggle between looped and non-looped position without a graph rebuild.

**Status** — `[ ] pending`

---

### Sub-Task 2 — Extend the reducer and `useDeck` hook

**Intent**
Add the reducer actions and hook callbacks for all new operations: SET_TEMPO, SET_CUE, JUMP_TO_CUE, SET_LOOP_IN, SET_LOOP_OUT, TOGGLE_LOOP (with re-base on loop exit). Expose them on the `UseDeck` interface so the UI components can call them.

**Expected Outcomes**
- `Action` union includes all six new action types.
- `reducer` handles each correctly, including the loop-exit re-base (TOGGLE_LOOP when active→false: set `baseNorm = currentPosition`, bump `seekGen`). The hook passes the live position into the action for this.
- `UseDeck` interface exports: `setTempo`, `setCue`, `jumpToCue`, `setLoopIn`, `setLoopOut`, `toggleLoop`.
- `useDeck` returns all six new callbacks using `useCallback`.
- The LOAD case resets all new fields (`loopIn: 0`, `loopOut: 1`, `loopActive: false`, `cueNorm: null`) alongside the existing fields.

**Todo List**
1. Add to the `Action` union:
   - `{ type: 'SET_TEMPO'; value: number }`
   - `{ type: 'SET_CUE'; norm: number }`
   - `{ type: 'JUMP_TO_CUE' }` (seeks to `cueNorm` if set)
   - `{ type: 'SET_LOOP_IN'; norm: number }`
   - `{ type: 'SET_LOOP_OUT'; norm: number }`
   - `{ type: 'TOGGLE_LOOP'; currentPos: number }` (carries current position for re-base on loop exit)
2. Implement each case in `reducer`:
   - `SET_TEMPO`: clamp value to `[0.5, 1.5]`, set `s.tempo`.
   - `SET_CUE`: set `s.cueNorm = a.norm`.
   - `JUMP_TO_CUE`: if `s.cueNorm !== null`, set `baseNorm = s.cueNorm`, bump `seekGen` (same pattern as SEEK).
   - `SET_LOOP_IN`: set `s.loopIn = a.norm`; if the result would make `loopIn >= loopOut`, push `loopOut` just past it.
   - `SET_LOOP_OUT`: set `s.loopOut = a.norm`; if the result would make `loopOut <= loopIn`, pull `loopIn` just before it.
   - `TOGGLE_LOOP`: if currently active (exit): `loopActive = false`, `baseNorm = a.currentPos`, bump `seekGen`. If not active (enter): `loopActive = true`.
   - Update the LOAD case to also reset: `loopIn: 0`, `loopOut: 1`, `loopActive: false`, `cueNorm: null`.
3. Add a `positionRef` ref (mirroring the existing `playingRef` pattern) and keep it in sync with `position` state.
4. Add six callbacks to `useDeck` body, all using `useCallback`:
   - `setTempo(value)` → `dispatch({ type: 'SET_TEMPO', value })`
   - `setCue()` → `dispatch({ type: 'SET_CUE', norm: positionRef.current })`
   - `jumpToCue()` → `dispatch({ type: 'JUMP_TO_CUE' })`
   - `setLoopIn()` → `dispatch({ type: 'SET_LOOP_IN', norm: positionRef.current })`
   - `setLoopOut()` → `dispatch({ type: 'SET_LOOP_OUT', norm: positionRef.current })`
   - `toggleLoop()` → `dispatch({ type: 'TOGGLE_LOOP', currentPos: positionRef.current })`
5. Add all six to the `UseDeck` interface and include them in the return value of `useDeck`.

**Relevant Context**
- [`src/useDeck.ts`](src/useDeck.ts) — `Action`, `reducer`, `UseDeck`, `useDeck`
- The existing `playingRef` pattern (ref kept in sync, read inside callbacks without re-subscribing) is exactly the pattern to replicate with `positionRef`.

**Status** — `[ ] pending`

---

### Sub-Task 3 — Add the TEMPO knob to `DeckControls`

**Intent**
Add a TEMPO knob to the existing mixer strip. This is a small, isolated UI change: one new `<Knob>` in `DeckControls`, reading `state.tempo` and calling `deck.setTempo`.

**Expected Outcomes**
- TEMPO knob appears in the console strip next to FILTER, labelled "TEMPO".
- Range: 0.5–1.5 (displayed as 50%–150%). Default: 1.0 (100%).
- The knob value display shows a percentage (e.g. "100%").
- Double-clicking resets to 1.0 (100%).
- Matches the UI shown in `images/phase4-feature1.png`.

**Todo List**
1. In [`src/components/DeckControls.tsx`](src/components/DeckControls.tsx), add a TEMPO `<Knob>` after the FILTER knob:
   - `value={state.tempo}`, `min={0.5}`, `max={1.5}`, `defaultValue={1}`, `label="TEMPO"`.
   - `format={(v) => \`${Math.round(v * 100)}%\``
   - `onChange={(v) => deck.setTempo(v)}`
2. The `UseDeck` type now includes `setTempo` (added in Sub-Task 2) — no import change needed.

**Relevant Context**
- [`src/components/DeckControls.tsx`](src/components/DeckControls.tsx)
- [`src/components/Knob.tsx`](src/components/Knob.tsx) — existing Knob API: `label`, `value`, `min`, `max`, `onChange`, `format`, `defaultValue`

**Status** — `[ ] pending`

---

### Sub-Task 4 — Add cue + loop transport controls to `DeckPanel`

**Intent**
Add two rows of buttons below the existing play/time row: (a) the Cue row — "Set Cue", "⏮ Cue", and a time display; (b) the Loop row — "Loop In", "Loop Out", "⊙ Loop ON", and a time range display. Both rows only render when a track is loaded.

**Expected Outcomes**
- "Set Cue" stamps the cue point at the current playhead position.
- "⏮ Cue" is disabled when no cue is set; it is visually highlighted (green `.active`) when a cue is set, matching the mockup.
- "Loop In" stamps the loop-in point at the current playhead.
- "Loop Out" stamps the loop-out point at the current playhead.
- "⊙ Loop ON" toggles the loop; highlighted (green `.active`) while the loop is active.
- The loop time range display shows `fmt(loopIn * duration) – fmt(loopOut * duration)`.
- Cue display shows `Cue: fmt(cueNorm * duration)` when a cue is set.
- Matches `images/phase4-feature2.png` through `images/phase4-feature4.png`.

**Todo List**
1. In [`src/components/DeckPanel.tsx`](src/components/DeckPanel.tsx), destructure the new callbacks from `deck`: `setCue`, `jumpToCue`, `setLoopIn`, `setLoopOut`, `toggleLoop`, and from `deck.state`: `cueNorm`, `loopIn`, `loopOut`, `loopActive`.
2. After the existing `.transport` div, add a `.cue-row` div rendered only when `track` is truthy:
   - `<button className="btn ghost" onClick={deck.setCue}>Set Cue</button>`
   - `<button className={\`btn ghost \${cueNorm !== null ? 'active' : ''}\`} onClick={deck.jumpToCue} disabled={cueNorm === null}>⏮ Cue</button>`
   - `<span className="time">{cueNorm !== null ? \`Cue: \${fmt(cueNorm * track.duration)}\` : ''}</span>`
3. After `.cue-row`, add a `.loop-row` div rendered only when `track` is truthy:
   - `<button className="btn ghost" onClick={deck.setLoopIn}>Loop In</button>`
   - `<button className="btn ghost" onClick={deck.setLoopOut}>Loop Out</button>`
   - `<button className={\`btn ghost \${loopActive ? 'active' : ''}\`} onClick={deck.toggleLoop}>⊙ Loop ON</button>`
   - `<span className="time">\`\${fmt(loopIn * track.duration)} – \${fmt(loopOut * track.duration)}\`</span>`

**Relevant Context**
- [`src/components/DeckPanel.tsx`](src/components/DeckPanel.tsx)
- Reference UI: `images/phase4-feature2.png`, `images/phase4-feature3.png`, `images/phase4-feature4.png`

**Status** — `[ ] pending`

---

### Sub-Task 5 — Draw cue + loop markers on the waveform canvas

**Intent**
Extend `Waveform.tsx` to accept optional `cueNorm`, `loopIn`, `loopOut`, `loopActive` props and draw coloured vertical marker lines over the waveform — a yellow "CUE" line, a green "IN" line, and an orange "OUT" line. A translucent fill is drawn between IN and OUT when the loop is active. Markers track the existing zoom/pan logic.

**Expected Outcomes**
- Cue marker: yellow vertical line labelled "CUE" at the top edge of the canvas.
- Loop In marker: green vertical line labelled "IN".
- Loop Out marker: orange vertical line labelled "OUT".
- When loop is active, the region between In and Out has a translucent teal overlay fill (`rgba(76, 194, 255, 0.15)`).
- Markers only render when their normalized position falls within the visible window (no out-of-bounds drawing).
- The loop fill is drawn before the marker lines so lines render on top.
- Matches `images/phase4-feature4.png`.

**Todo List**
1. Add optional props to `Waveform`'s `Props` interface:
   - `cueNorm?: number | null`
   - `loopIn?: number`
   - `loopOut?: number`
   - `loopActive?: boolean`
2. In the `draw` callback, after blitting the waveform bitmap and before drawing the playhead:
   a. If `loopActive` and both `loopIn` and `loopOut` are defined, compute `x1` and `x2` using the same `((norm * total - start) / win) * cssW` formula as the playhead. Clamp both to `[0, cssW]`. Fill a rectangle with `rgba(76, 194, 255, 0.15)` between x1 and x2.
   b. For each marker (`loopIn` green "IN", `loopOut` orange "OUT", `cueNorm` yellow "CUE"), if the value is defined and its canvas x falls within `[0, cssW]`: stroke a 1px vertical line the full canvas height, then `ctx.fillText` the label at the top (y ≈ 10px).
3. Keep the existing red playhead as the last drawn element (on top of all markers).
4. Add `cueNorm`, `loopIn`, `loopOut`, `loopActive` to the `draw` `useCallback` dependency array.
5. In [`src/components/DeckPanel.tsx`](src/components/DeckPanel.tsx), pass the four new props to `<Waveform>`.

**Relevant Context**
- [`src/components/Waveform.tsx`](src/components/Waveform.tsx) — `draw` callback, `windowFor`, canvas coordinate math
- The playhead stroke near line 120 is the direct pattern to follow for all marker lines.

**Status** — `[ ] pending`

---

### Sub-Task 6 — Add CSS for new UI elements

**Intent**
Add the minimal CSS needed for the `.cue-row` and `.loop-row` flex layout rows, and a `.btn.ghost.active` state that highlights engaged buttons in green.

**Expected Outcomes**
- `.cue-row` and `.loop-row` lay out as flex rows, matching the spacing and alignment of the existing `.transport` row.
- Ghost buttons with the `.active` class render with a green background and dark text, consistent with the mockup's "Set Cue" / "Loop ON" highlighted states.
- No unintended style changes to existing elements.

**Todo List**
1. In [`src/index.css`](src/index.css), add immediately after the `.transport` rule:
   ```css
   .cue-row,
   .loop-row {
     display: flex;
     align-items: center;
     gap: 0.6rem;
     margin-top: 0.35rem;
   }
   ```
2. Add after the existing `.btn.ghost` rule:
   ```css
   .btn.ghost.active {
     background: #4caf50;
     color: #0a0c10;
     border-color: #4caf50;
   }
   ```

**Relevant Context**
- [`src/index.css`](src/index.css) — `.transport` (line 274) and `.btn.ghost` (line 103) are the style anchors.

**Status** — `[ ] pending`

---

## Ordering & Dependencies

```
Sub-Task 1  (deck.ts — DSP state + loop graph)
    ↓
Sub-Task 2  (useDeck.ts — reducer actions + hook callbacks)
    ↓
Sub-Tasks 3, 4, 5, 6  (UI layer — independent of each other)
```

Sub-Tasks 3–6 can be done in any order once Sub-Tasks 1 and 2 are complete. Each targets a single file with no cross-dependencies.
