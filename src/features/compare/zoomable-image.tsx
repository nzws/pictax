import { clsx } from 'clsx';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';

import { useElementSize } from '../../app/use-element-size';
import { fitScale, panBy, resolve, wheelFactor, zoomAt } from '../../lib/zoom';
import type { Frame, ZoomView } from '../../lib/zoom';

interface ZoomableImageProps {
  src: string;
  alt: string;
  view: ZoomView;
  /** Where a double-click returns to. */
  resetView: ZoomView;
  onViewChange: (view: ZoomView) => void;
  className?: string;
}

/** A photo the wheel zooms around the pointer and a drag pans, drawn from a shared view. */
export function ZoomableImage({
  src,
  alt,
  view,
  resetView,
  onViewChange,
  className,
}: ZoomableImageProps): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const { width, height } = useElementSize(box);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const frame: Frame | null =
    natural === null || width === 0 || height === 0
      ? null
      : { viewW: width, viewH: height, imageW: natural.width, imageH: natural.height };

  // Wheel events can outrun renders; chain each change on the last one sent, not on the prop.
  const latest = useRef(view);
  useLayoutEffect(() => {
    latest.current = view;
  }, [view]);
  const change = (next: ZoomView): void => {
    latest.current = next;
    onViewChange(next);
  };

  const onWheel = useEffectEvent((event: WheelEvent) => {
    const rect = box.current?.getBoundingClientRect();
    if (frame === null || rect === undefined) {
      return;
    }
    event.preventDefault();
    const factor = wheelFactor(event.deltaY, event.ctrlKey);
    change(
      zoomAt(latest.current, frame, {
        factor,
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      }),
    );
  });
  // React attaches wheel listeners as passive, and a passive listener cannot stop the scroll.
  useEffect(() => {
    const element = box.current;
    const listener = (event: WheelEvent): void => {
      onWheel(event);
    };
    element?.addEventListener('wheel', listener, { passive: false });
    return () => {
      element?.removeEventListener('wheel', listener);
    };
  }, []);

  const dragFrom = useRef<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const placed = frame === null ? null : resolve(view, frame);
  const zoomed = frame !== null && placed !== null && placed.scale > fitScale(frame);

  return (
    <div
      ref={box}
      className={clsx(
        'relative size-full overflow-hidden',
        zoomed && (dragging ? 'cursor-grabbing' : 'cursor-grab'),
        className,
      )}
      onPointerDown={(event) => {
        if (zoomed && event.button === 0) {
          event.currentTarget.setPointerCapture(event.pointerId);
          dragFrom.current = { x: event.clientX, y: event.clientY };
          setDragging(true);
        }
      }}
      onPointerMove={(event) => {
        const from = dragFrom.current;
        if (from !== null && frame !== null) {
          dragFrom.current = { x: event.clientX, y: event.clientY };
          change(
            panBy(latest.current, frame, {
              dx: event.clientX - from.x,
              dy: event.clientY - from.y,
            }),
          );
        }
      }}
      onPointerUp={() => {
        dragFrom.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {
        dragFrom.current = null;
        setDragging(false);
      }}
      onDoubleClick={() => {
        change(resetView);
      }}
    >
      <img
        src={src}
        alt={alt}
        draggable={false}
        decoding="async"
        onLoad={(event) => {
          const image = event.currentTarget;
          setNatural({ width: image.naturalWidth, height: image.naturalHeight });
        }}
        className="absolute top-0 left-0 block max-w-none origin-top-left select-none"
        style={
          natural === null || placed === null
            ? { visibility: 'hidden' }
            : {
                width: natural.width,
                height: natural.height,
                transform: `translate(${placed.x}px, ${placed.y}px) scale(${placed.scale})`,
              }
        }
      />
    </div>
  );
}
