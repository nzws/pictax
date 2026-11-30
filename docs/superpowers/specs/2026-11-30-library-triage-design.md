# Library triage: drag to move, hide faster, archive, and synced zoom

## Intent

Triage a shoot like an inbox: sort shots into the right groups, hide what will not be
posted, and see at a glance which days and groups still need attention. Comparing shots
needs a free zoom that stays aligned across the panes.

## Goals

1. **Drag photos between groups.** Drag a photo cell onto a group in the sidebar or onto a
   group header in the grid. With several photos selected, the drag carries the selection.
   A group left empty disappears (the backend already prunes empty groups in
   `grouping::store::prune_empty`).
2. **Hide shortcut.** `h` toggles hidden on the focused photo's group, in the library and
   in compare.
3. **Hide a whole day.** The day view's header has 「未対応をすべて非表示」, which hides
   every unhandled group of that day.
4. **Archive in the sidebar.** The 撮影日 and グループ sections each get a collapsed
   「アーカイブ」. A group is archived when it is hidden or posted (the same rule as the
   unhandled scope). A day is archived when every group of that day is archived.
5. **Synced zoom in compare.**
   - Side by side: the wheel zooms every pane to the same scale around the pointer, a drag
     pans every pane by the same amount, and a double-click returns to fit.
   - Space (single photo): starts at 100%; wheel zoom, drag pan, double-click back to 100%.
   - Zoom and pan persist while moving between photos, so focus can be compared in place.
   - Scale range: fit to 400%.

## Non-goals

- Dragging to create a new group. The 「グループを移動」 menu stays for that and for keyboard use.
- Dragging photos out of the app or files into it.
- Telling trackpad two-finger scroll apart from a mouse wheel. Both zoom; pinch also zooms.

## Constraints

- No backend changes: `move_photos`, `set_group_hidden` and `GroupSummary.{day,hidden,posted}`
  cover everything. Archive state is derived on the frontend.
- Drag uses `@dnd-kit` (already a dependency), not HTML5 drag and drop, which collides with
  Tauri's file-drop handling.
- The `h` key goes through `SHORTCUTS`; labels follow the 書き言葉 rule.

## Approaches

- **Drag: `@dnd-kit` (picked)** vs HTML5 DnD. HTML5 is lighter but unreliable inside the
  Tauri webview. dnd-kit also gives keyboard and pointer sensors and a drag overlay.
- **Archive: derive on the frontend (picked)** vs a backend `archived` flag. The rule is a
  pure function of fields the frontend already has; a stored flag would drift.
- **Zoom: one shared `useZoomPan` state rendered with CSS `transform` (picked)** vs native
  scroll containers synced by scroll events. Transforms keep panes exactly aligned and
  replace the current 100% view, whose `overflow-auto` box does not scroll today.

## Left to the builder

- Drop-target highlighting, the drag overlay's look, and the collapse control's look.
- Whether the shared zoom state lives in the compare view or the store.
