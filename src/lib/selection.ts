import type { PhotoId } from '../bindings/PhotoId';

/** Multi-selection over an ordered list: the selected set, the range anchor and the cursor. */
export interface Selection {
  ids: ReadonlySet<PhotoId>;
  anchor: PhotoId | null;
  focus: PhotoId | null;
}

export interface Modifiers {
  /** Shift: extend from the anchor. */
  range: boolean;
  /** Command: add or remove one item. */
  toggle: boolean;
}

export const EMPTY_SELECTION: Selection = { ids: new Set(), anchor: null, focus: null };

export const NO_MODIFIERS: Modifiers = { range: false, toggle: false };

export function single(id: PhotoId): Selection {
  return { ids: new Set([id]), anchor: id, focus: id };
}

function between(order: readonly PhotoId[], from: PhotoId, to: PhotoId): PhotoId[] {
  const start = order.indexOf(from);
  const end = order.indexOf(to);
  if (start === -1 || end === -1) {
    return [to];
  }
  return order.slice(Math.min(start, end), Math.max(start, end) + 1);
}

/** A click (or arrow press) on one item, with the modifiers held. */
export interface Click extends Modifiers {
  id: PhotoId;
}

/** Click semantics of a macOS file browser. */
export function select(selection: Selection, order: readonly PhotoId[], click: Click): Selection {
  const { id } = click;
  if (click.range && selection.anchor !== null) {
    const range = between(order, selection.anchor, id);
    const ids = click.toggle ? new Set([...selection.ids, ...range]) : new Set(range);
    return { ids, anchor: selection.anchor, focus: id };
  }
  if (click.toggle) {
    const ids = new Set(selection.ids);
    if (ids.has(id)) {
      ids.delete(id);
    } else {
      ids.add(id);
    }
    return { ids, anchor: id, focus: id };
  }
  return single(id);
}

/**
 * A mouse press. Pressing a photo of a multi-selection keeps the selection so it can be dragged;
 * the click that follows, if no drag happened, narrows it to that photo.
 */
export function press(
  selection: Selection,
  order: readonly PhotoId[],
  click: Click,
): { next: Selection; collapseOnClick: boolean } {
  if (!click.range && !click.toggle && selection.ids.size > 1 && selection.ids.has(click.id)) {
    return { next: { ...selection, focus: click.id }, collapseOnClick: true };
  }
  return { next: select(selection, order, click), collapseOnClick: false };
}

export function selectAll(order: readonly PhotoId[]): Selection {
  const [first] = order;
  return { ids: new Set(order), anchor: first ?? null, focus: order.at(-1) ?? null };
}

/** Drops ids that are no longer listed, and moves the cursor onto a listed item. */
export function prune(selection: Selection, order: readonly PhotoId[]): Selection {
  const listed = new Set(order);
  const ids = new Set([...selection.ids].filter((id) => listed.has(id)));
  const keep = (id: PhotoId | null): PhotoId | null => (id !== null && listed.has(id) ? id : null);
  if (ids.size === selection.ids.size && keep(selection.focus) === selection.focus) {
    return selection;
  }
  return { ids, anchor: keep(selection.anchor), focus: keep(selection.focus) };
}

/** Selected ids in list order; the focused item alone when nothing is selected. */
export function targets(selection: Selection, order: readonly PhotoId[]): PhotoId[] {
  const picked = order.filter((id) => selection.ids.has(id));
  if (picked.length > 0) {
    return picked;
  }
  return selection.focus === null ? [] : [selection.focus];
}
