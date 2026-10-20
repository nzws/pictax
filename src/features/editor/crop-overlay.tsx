import { clsx } from 'clsx';
import { useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';

import type { CropRect } from '../../bindings/CropRect';
import { CROP_HANDLES, moveCrop, resizeCrop } from '../../lib/geometry';
import type { CropHandle, Size } from '../../lib/geometry';

const HANDLE_POSITION: Record<CropHandle, string> = {
  nw: 'top-0 left-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize',
  n: 'top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize',
  ne: 'top-0 right-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize',
  e: 'top-1/2 right-0 translate-x-1/2 -translate-y-1/2 cursor-ew-resize',
  se: 'right-0 bottom-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize',
  s: 'bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 cursor-ns-resize',
  sw: 'bottom-0 left-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize',
  w: 'top-1/2 left-0 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize',
};

const HANDLE_SHAPE: Record<CropHandle, string> = {
  nw: 'size-2.5',
  ne: 'size-2.5',
  se: 'size-2.5',
  sw: 'size-2.5',
  n: 'h-1 w-4',
  s: 'h-1 w-4',
  e: 'h-4 w-1',
  w: 'h-4 w-1',
};

const KEY_STEP: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

interface Drag {
  pointerId: number;
  handle: CropHandle | 'move';
  x: number;
  y: number;
  start: CropRect;
}

interface CropOverlayProps {
  crop: CropRect;
  frame: Size;
  ratio: number | null;
  onPreview: (crop: CropRect) => void;
  onCommit: () => void;
}

/** Crop frame over the preview: drag inside to move, drag a handle to resize (ratio-locked). */
export function CropOverlay({
  crop,
  frame,
  ratio,
  onPreview,
  onCommit,
}: CropOverlayProps): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState(false);

  const begin = (handle: Drag['handle'], event: PointerEvent<HTMLElement>): void => {
    if (event.button !== 0 || drag.current !== null) {
      return;
    }
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      handle,
      x: event.clientX,
      y: event.clientY,
      start: crop,
    };
    setDragging(true);
  };

  const update = (event: PointerEvent<HTMLElement>): void => {
    const { current } = drag;
    const bounds = rootRef.current?.getBoundingClientRect();
    if (current?.pointerId !== event.pointerId || bounds === undefined) {
      return;
    }
    const dx = (event.clientX - current.x) / bounds.width;
    const dy = (event.clientY - current.y) / bounds.height;
    onPreview(
      current.handle === 'move'
        ? moveCrop(current.start, dx, dy)
        : resizeCrop(current.start, { handle: current.handle, dx, dy, frame, ratio }),
    );
  };

  const end = (event: PointerEvent<HTMLElement>): void => {
    if (drag.current?.pointerId !== event.pointerId) {
      return;
    }
    drag.current = null;
    setDragging(false);
    onCommit();
  };

  const nudge = (event: KeyboardEvent<HTMLButtonElement>): void => {
    const step = KEY_STEP[event.key];
    if (step === undefined) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const amount = event.shiftKey ? 0.05 : 0.005;
    onPreview(moveCrop(crop, step[0] * amount, step[1] * amount));
    onCommit();
  };

  return (
    <div ref={rootRef} className="absolute inset-0 overflow-hidden">
      <div
        className="has-focus-visible:ring-accent absolute shadow-[0_0_0_100vmax_rgb(16_16_18/0.62)] ring-1 ring-white/80 has-focus-visible:ring-2"
        style={{
          left: `${crop.x * 100}%`,
          top: `${crop.y * 100}%`,
          width: `${crop.width * 100}%`,
          height: `${crop.height * 100}%`,
        }}
      >
        <div
          aria-hidden="true"
          className={clsx(
            'pointer-events-none absolute inset-0 transition-opacity duration-150',
            dragging ? 'opacity-100' : 'opacity-0',
          )}
        >
          <span className="absolute inset-y-0 left-1/3 w-px bg-white/40" />
          <span className="absolute inset-y-0 left-2/3 w-px bg-white/40" />
          <span className="absolute inset-x-0 top-1/3 h-px bg-white/40" />
          <span className="absolute inset-x-0 top-2/3 h-px bg-white/40" />
        </div>
        <button
          type="button"
          aria-label="切り抜き範囲。ドラッグか矢印キーで移動、角と辺のつまみで大きさを変更"
          onKeyDown={nudge}
          onPointerDown={(event) => {
            begin('move', event);
          }}
          onPointerMove={update}
          onPointerUp={end}
          onPointerCancel={end}
          className="absolute inset-0 cursor-move touch-none outline-none"
        />
        {CROP_HANDLES.map((handle) => (
          <span
            key={handle}
            aria-hidden="true"
            onPointerDown={(event) => {
              begin(handle, event);
            }}
            onPointerMove={update}
            onPointerUp={end}
            onPointerCancel={end}
            className={clsx(
              'absolute grid size-5 touch-none place-items-center',
              HANDLE_POSITION[handle],
            )}
          >
            <span
              className={clsx(
                'block bg-white shadow-[0_0_2px_rgb(0_0_0/0.7)]',
                HANDLE_SHAPE[handle],
              )}
            />
          </span>
        ))}
      </div>
    </div>
  );
}
