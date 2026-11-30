# Library Triage Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Drag photos between groups, hide groups faster (`h`, a day-wide button), fold handled days and groups into a sidebar archive, and zoom/pan the compare panes in sync.

**Architecture:** Frontend only; the existing `move_photos` and `set_group_hidden` commands and `GroupSummary.{day,hidden,posted}` cover the data. Archive state and zoom maths are pure functions in `src/lib/` with unit tests; components consume them. Drag uses `@dnd-kit/core` with one `DndContext` around the library's sidebar and grid.

**Tech Stack:** React 19, TypeScript, zustand store, `@dnd-kit/core`, vitest + Testing Library, Playwright e2e on the fake backend.

**Spec:** `docs/superpowers/specs/2026-11-30-library-triage-design.md`

## Global Constraints

- No Rust, migration or bindings changes.
- UI copy is 書き言葉 labels; keys only through `SHORTCUTS` in `src/app/shortcuts.ts`.
- A group is archived when `hidden || posted`. A day is archived when it has at least one group and every group with that `day` is archived.
- Zoom range: fit … 400% (`MAX_SCALE = 4`, in displayed px per preview px).
- Space view starts at 100% (`scale: 1`); side-by-side starts at fit; double-click resets to that start.
- Kebab-case file names, named exports, no lint disables.
- Every task ends with `mise x -- pnpm check` green and one Conventional Commit, not GPG-signed.

## Review Focus

1. Pressing on one photo of a multi-selection must not collapse the selection before a drag starts — Task 4 pins it.
2. A drag that ends outside any target, or on the photo's own group, must not call `move_photos` — Task 5 pins it.
3. Wheel over a compare pane must zoom without scrolling the page (non-passive listener + `preventDefault`) — Task 6 pins it.
4. Zooming out past fit must snap to fit, not shrink the image or drift it off-centre — Task 6 pins it in `zoom.test.ts`.
5. The archive must stay reachable when the current scope is an archived day or group — Task 1 pins it (archive section opens itself).

---

### Task 1: Sidebar archive for days and groups

**Files:**

- Create: `src/lib/archive.ts`, `src/lib/archive.test.ts`
- Modify: `src/features/library/sidebar.tsx`
- Test: `src/features/library/archive.test.tsx`

**Interfaces:**

- Produces: `isArchived(group: Pick<GroupSummary, 'hidden' | 'posted'>): boolean`; `partitionDays(days: readonly DaySummary[], groups: readonly GroupSummary[]): { active: DaySummary[]; archived: DaySummary[] }`; `unhandledGroupsOfDay(groups: readonly GroupSummary[], day: string): GroupSummary[]` (groups with that `day` and `!isArchived`).

- [ ] **Step 1: Unit tests** in `src/lib/archive.test.ts`: `isArchived` is true for hidden, true for posted, false for neither. `partitionDays`: a day whose two groups are hidden+posted is archived; a day with one unhandled group is active; a day with no groups is active; order of input days is preserved in both lists.
- [ ] **Step 2: Run** `mise x -- pnpm vitest run src/lib/archive.test.ts` — FAIL (module missing).
- [ ] **Step 3: Implement** `src/lib/archive.ts`.
- [ ] **Step 4: Component test** `src/features/library/archive.test.tsx` with `renderApp()`: hide a group via its `このグループを非表示` header button → the sidebar `グループ` section no longer lists it; a button `アーカイブ` (with `aria-expanded="false"`) is shown; clicking it reveals the group. Second test: with scope on a group, hiding it opens the archive automatically (`aria-expanded="true"`) so the current item stays visible.
- [ ] **Step 5: Implement in `sidebar.tsx`:** an `Archive` disclosure (`<li>` with a quiet button labelled `アーカイブ` + count, `aria-expanded`, chevron icon) at the end of the 撮影日 section and of `GroupsSection`; archived items render inside it with the same `Item`. Expanded state is local `useState`, forced open while the current scope is an archived item. Show the 撮影日 section when either list is non-empty. Group count in the グループ title counts active groups only.
- [ ] **Step 6: Run** `mise x -- pnpm check` — PASS.
- [ ] **Step 7: Commit** `feat(library): fold hidden and posted groups and handled days into an archive`

### Task 2: `h` toggles the group's hidden state

**Files:**

- Modify: `src/app/shortcuts.ts`, `src/features/library/use-library-hotkeys.ts`, `src/features/library/library-view.tsx`, `src/features/library/use-photo-actions.ts`, `src/features/compare/compare-view.tsx`
- Test: `src/features/library/hide-shortcut.test.tsx`

**Interfaces:**

- Produces: `SHORTCUTS.library.keys.hideGroup` and `SHORTCUTS.compare.keys.hideGroup` = `{ chords: ['h'], label: 'グループの非表示を切り替え' }`; `PhotoActions.setGroupHidden(groupId: GroupId, hidden: boolean): Promise<void>` which toasts `グループを非表示にしました` / `グループを再表示しました`.
- `useLibraryHotkeys` gains `onToggleHidden: () => void`.

- [ ] **Step 1: Test:** in the library, click `DSC01001`, press `h` → toast `グループを非表示にしました` and that group's header button reads `このグループを再表示`; press `h` again → `グループを再表示しました`. In compare (open with Enter), `h` → toast `グループを非表示にしました`.
- [ ] **Step 2: Run** it — FAIL.
- [ ] **Step 3: Implement:** add the shortcut entries; `setGroupHidden` in `usePhotoActions`; library resolves the focused photo's `groupId` → group, toggles `!group.hidden`; compare toggles `group` of the view. `HideGroupButton` switches to `actions.setGroupHidden`. The shortcut sheet and `responding-chords` pick the key up from the table.
- [ ] **Step 4: Run** `mise x -- pnpm check` — PASS (the shortcut-sheet and responding-chords tests cover the new key).
- [ ] **Step 5: Commit** `feat(library): toggle a group's hidden state with H`

### Task 3: Hide every unhandled group of a day

**Files:**

- Modify: `src/features/library/library-view.tsx`, `src/features/library/use-photo-actions.ts`
- Test: `src/features/library/hide-day.test.tsx`

**Interfaces:**

- Consumes: `unhandledGroupsOfDay` (Task 1).
- Produces: `PhotoActions.hideGroups(groupIds: readonly GroupId[]): Promise<void>` — hides each, one toast `${n}グループを非表示にしました`.

- [ ] **Step 1: Test:** click the first 撮影日 item in the sidebar; click `未対応をすべて非表示` → toast `…グループを非表示にしました`; the button becomes disabled; the day now appears inside the 撮影日 archive.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement:** when `scope.kind === 'day'`, the header shows `<Button size="sm" icon="eyeOff">未対応をすべて非表示</Button>`, disabled when `unhandledGroupsOfDay(groups, scope.day)` is empty.
- [ ] **Step 4: Run** `mise x -- pnpm check` — PASS.
- [ ] **Step 5: Commit** `feat(library): hide every unhandled group of a day at once`

### Task 4: Keep a multi-selection when pressing one of its photos

**Files:**

- Modify: `src/lib/selection.ts`, `src/lib/selection.test.ts` (create if absent), `src/features/library/photo-grid.tsx`, `src/features/library/photo-cell.tsx`

**Interfaces:**

- Produces: `press(selection: Selection, order: readonly PhotoId[], click: Click): { next: Selection; collapseOnClick: boolean }` — a plain press (no range/toggle) on a photo already in a selection of 2+ returns the selection unchanged with focus moved to it and `collapseOnClick: true`; every other case returns `select(...)` and `false`. `Cell` gains `onClickRelease: (id: PhotoId, event: MouseEvent) => void`, called from `onClick`. The grid records the press position; on click it collapses to `single(id)` only if that press returned `collapseOnClick` and the pointer moved less than 6px (the drag activation distance in Task 5), so a drag that ends back on the cell keeps the selection.

- [ ] **Step 1: Unit tests** for `press`: plain press on a selected photo in a 3-photo selection keeps 3 ids, focus = that id, `collapseOnClick` true; plain press on an unselected photo → `single`; ⌘-press still toggles.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** `press`; wire grid mousedown → `press`, click → collapse when pending.
- [ ] **Step 4: Run** `mise x -- pnpm check` — PASS (existing `library-keyboard` tests guard selection).
- [ ] **Step 5: Commit** `refactor(library): collapse a multi-selection on click, not on press`

### Task 5: Drag photos onto a group

**Files:**

- Create: `src/features/library/photo-drag.tsx`, `src/features/library/photo-drag.test.ts`, `e2e/library-triage.spec.ts`
- Modify: `src/features/library/library-view.tsx`, `src/features/library/photo-grid.tsx`, `src/features/library/photo-cell.tsx`, `src/features/library/sidebar.tsx`

**Interfaces:**

- Consumes: `press`/collapse flag (Task 4), `PhotoActions.move`.
- Produces in `photo-drag.tsx`:
  - `groupDropId(id: GroupId): string` → `group:${id}`; `parseGroupDropId(id: unknown): GroupId | null`.
  - `photosToDrag(selection: Selection, order: readonly PhotoId[], dragged: PhotoId): PhotoId[]` — the ordered selection if it contains `dragged`, else `[dragged]`.
  - `photosToMove(dragged: readonly PhotoId[], target: GroupId, groupOf: (id: PhotoId) => GroupId | null): PhotoId[]` — drops photos already in `target`.
  - `PhotoDragProvider({ children })`: `DndContext` with `PointerSensor` (`activationConstraint: { distance: 6 }`), a `DragOverlay` showing the dragged photo's thumbnail plus a count badge when more than one, `onDragEnd` → `actions.move(photosToMove(...), target)` when non-empty.
  - `useGroupDrop(id: GroupId): { setNodeRef; isOver: boolean }` (wraps `useDroppable`).
- `Cell` uses `useDraggable({ id: photo.id })`; spread its listeners alongside the existing `onMouseDown`.

- [ ] **Step 1: Unit tests** in `photo-drag.test.ts`: `parseGroupDropId('group:7')` → 7, `'x'`/`null` → null; `photosToDrag` with selection {2,3} dragging 3 → [2,3], dragging 5 → [5]; `photosToMove` drops photos whose group is the target, returns `[]` when all are.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** `photo-drag.tsx`; wrap the library grid `<section>` and `<Sidebar />` in `PhotoDragProvider`; sidebar group items (active and archived) and grid section `Header`s use `useGroupDrop` and show `isOver` with `bg-accent-soft ring-1 ring-accent`.
- [ ] **Step 4: E2E** `e2e/library-triage.spec.ts`: open, select `DSC01001` and ⌘-click `DSC01002`, drag `DSC01002` with `page.mouse` (down, move 10px, move to the sidebar's last group item, up) → toast `2枚を移動しました`; the target group's count in the sidebar grew by 2. Second test: drag a group's only photo elsewhere → that group disappears from the sidebar.
- [ ] **Step 5: Run** `mise x -- pnpm test:e2e e2e/library-triage.spec.ts` and `mise x -- pnpm check` — PASS.
- [ ] **Step 6: Commit** `feat(library): drag photos onto a group to move them`

### Task 6: Zoom maths and the zoomable image

**Files:**

- Create: `src/lib/zoom.ts`, `src/lib/zoom.test.ts`, `src/features/compare/zoomable-image.tsx`

**Interfaces:**

- Produces in `src/lib/zoom.ts`:
  - `interface ZoomView { scale: number | 'fit'; cx: number; cy: number }` — `scale` is displayed px per preview px; `cx, cy` are the image fractions (0–1) at the viewport centre.
  - `FIT_VIEW: ZoomView = { scale: 'fit', cx: 0.5, cy: 0.5 }`, `ACTUAL_VIEW = { scale: 1, cx: 0.5, cy: 0.5 }`, `MAX_SCALE = 4`.
  - `interface Frame { viewW: number; viewH: number; imageW: number; imageH: number }` (image = preview natural size).
  - `fitScale(frame: Frame): number` = `min(viewW/imageW, viewH/imageH)` (no cap at 1, so small previews still fill the pane).
  - `resolve(view: ZoomView, frame: Frame): { scale: number; x: number; y: number }` — effective scale `max(view scale, fit)`, and the image's top-left offset in px; on an axis where the scaled image is smaller than the viewport it is centred, otherwise `cx/cy` is clamped so no gap shows.
  - `zoomAt(view: ZoomView, frame: Frame, factor: number, px: number, py: number): ZoomView` — keeps the image point under viewport pixel `(px, py)` fixed; result scale clamped to `[fit, MAX_SCALE]`; reaching fit returns `FIT_VIEW`.
  - `panBy(view: ZoomView, frame: Frame, dx: number, dy: number): ZoomView` — moves the image by screen px (`cx -= dx / (scale * imageW)`), clamped like `resolve`; a fit view stays fit.
  - `wheelFactor(deltaY: number, pinch: boolean): number` = `Math.exp(-deltaY * (pinch ? 0.01 : 0.002))`.
- `ZoomableImage({ src, alt, view, onViewChange, resetView, dimmed? })`: measures its box (`useElementSize`) and the `<img>`'s natural size on load; renders the image absolutely positioned with `transform: translate(x,y) scale(s)`, `transform-origin: 0 0`; a non-passive `wheel` listener calls `preventDefault` and `onViewChange(zoomAt(...))`; pointer drag (pointer capture) calls `panBy`; `onDoubleClick` → `onViewChange(resetView)`. Cursor `grab`/`grabbing` when zoomed past fit.

- [ ] **Step 1: Unit tests** (`zoom.test.ts`, frame 1000×500 view, 4000×2000 image): `fitScale` = 0.25; `resolve(FIT_VIEW)` → scale 0.25, x 0, y 0; `zoomAt(FIT_VIEW, frame, 2, 500, 250)` keeps centre → `cx 0.5, cy 0.5, scale 0.5`; `zoomAt` at corner pixel (0,0) from fit by 2 → the image point at (0,0) stays at (0,0) (`resolve(...).x === 0 && y === 0`); zooming out from 0.5 by 0.1 → `FIT_VIEW`; zoom past 4 clamps to 4; `panBy` at scale 1 by (100, 0) → `cx` decreases by 100/4000; `panBy` far beyond the edge clamps so `resolve(...).x` ≤ 0 and ≥ `viewW − imageW*scale`; `wheelFactor(100, false) < 1 < wheelFactor(-100, false)`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** `zoom.ts`, then `zoomable-image.tsx`.
- [ ] **Step 4: Component test** in `src/features/compare/zoomable-image.test.tsx`: render with a fixed-size mock (`useElementSize` returns 1000×500 via a wrapper with inline size; fire `load` on the img after setting `naturalWidth/Height` with `Object.defineProperty`); `fireEvent.wheel(box, { deltaY: -100 })` → `onViewChange` called with `scale > 0.25` and the event's `defaultPrevented` is true.
- [ ] **Step 5: Run** `mise x -- pnpm check` — PASS.
- [ ] **Step 6: Commit** `feat(compare): add wheel zoom and drag pan maths and image`

### Task 7: Synced zoom in compare and the Space view

**Files:**

- Modify: `src/features/compare/compare-view.tsx`, `src/features/compare/compare-panes.tsx`, `src/features/compare/zoom-view.tsx`
- Test: `src/features/compare/compare-zoom.test.tsx`

**Interfaces:**

- Consumes: `ZoomableImage`, `ZoomView`, `FIT_VIEW`, `ACTUAL_VIEW` (Task 6).
- `CompareView` holds `const [view, setView] = useState<ZoomView>(FIT_VIEW)`; toggling Space sets `ACTUAL_VIEW` on entry and `FIT_VIEW` on exit; moving between photos keeps `view`.
- `Pane` gains `view`, `onViewChange`; its image area becomes `ZoomableImage` with `resetView={FIT_VIEW}`. `Pane` stops being a `<button>`: it is a `<div role="group">` with the existing label, and activation happens on `pointerdown` (so a pan also activates it) and via the existing filmstrip/arrow keys; keep `aria-pressed` semantics through `aria-current` on the active pane.
- `ZoomView` takes `view`, `onViewChange` and renders `ZoomableImage` with `resetView={ACTUAL_VIEW}`, replacing the `overflow-auto` scroller (which never scrolled: its flex box had no `min-h-0`).

- [ ] **Step 1: Test:** open compare with 2 panes; wheel (`deltaY: -200`) over the first pane → both pane images carry the same `transform` scale (read `style.transform` of both `img`s, after faking natural sizes as in Task 6); press Space → the image's transform scale is 1; wheel → scale changes; double-click → back to 1; Escape then wheel/double-click on a pane → back to fit (both panes' scale equal to their fit).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run** `mise x -- pnpm check` and `mise x -- pnpm test:e2e` (existing compare flows in `vertical-slice.spec.ts` click panes) — PASS.
- [ ] **Step 5: Commit** `feat(compare): zoom and pan every pane together with the wheel`

### Task 8: Milestone review

- [ ] Run `.audit/reviews/codex-review.sh <first-commit-of-branch>^ .audit/reviews/<date>-library-triage.md "drag-to-move, archive, hide shortcut, synced zoom"`.
- [ ] Fix confirmed findings, each with a regression test that fails first; commit `docs: record the library-triage review` with the review file.
