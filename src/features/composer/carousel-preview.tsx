import { clsx } from 'clsx';
import { useEffect, useRef, useState } from 'react';

import { useBackend } from '../../app/backend-context';
import { useApp } from '../../app/store';
import { useBackendQuery } from '../../app/use-backend-query';
import type { Aspect } from '../../bindings/Aspect';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import { Icon } from '../../ui/icon';
import { PhotoImage } from '../../ui/photo-image';

const ASPECT_CLASS: Record<Aspect, string> = {
  portrait: 'aspect-[4/5]',
  square: 'aspect-square',
  landscape: 'aspect-[1.91/1]',
};

/** The photo rendered with its saved edit in the post's aspect, refreshed when it is edited. */
function useRenderPreview(id: PhotoId, aspect: Aspect): string | null {
  const backend = useBackend();
  const query = useBackendQuery(
    `render-preview:${id}:${aspect}`,
    () => backend.invoke('get_render_preview', { photoId: id, aspect }),
    (event) => event.type === 'photosChanged' && event.photoIds.includes(id),
  );
  return query.data ?? null;
}

/** The connected Instagram username, re-read when settings close since sign-in happens there. */
function useAccountName(): string {
  const backend = useBackend();
  const settingsOpen = useApp((state) => state.settingsOpen);
  const status = useBackendQuery(
    `instagram-status:${settingsOpen ? 'open' : 'closed'}`,
    () => backend.invoke('instagram_status'),
    [],
  );
  const username = status.data?.connected === true ? status.data.username : null;
  return username ?? 'your.account';
}

function Slide({
  id,
  photo,
  aspect,
  position,
}: {
  id: PhotoId;
  photo: PhotoSummary | undefined;
  aspect: Aspect;
  position: number;
}): React.JSX.Element {
  const rendered = useRenderPreview(id, aspect);
  return (
    <div className="h-full w-full shrink-0 snap-center bg-black">
      <PhotoImage path={rendered ?? photo?.thumbPath ?? null} alt={`${position}枚目`} fit="cover" />
    </div>
  );
}

/**
 * How the post will look in the feed: every image cropped to the draft's aspect, swiped
 * horizontally with the native momentum of a scroll-snap track.
 */
export function CarouselPreview({
  ids,
  photos,
  aspect,
  caption,
  title,
  location,
}: {
  ids: readonly PhotoId[];
  photos: ReadonlyMap<PhotoId, PhotoSummary>;
  aspect: Aspect;
  caption: string;
  title: string;
  location: string | null;
}): React.JSX.Element {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const account = useAccountName();
  const [cover] = ids;
  // A new cover (reorder or removal) brings the preview back to the first slide.
  useEffect(() => {
    if (cover !== undefined) {
      track.current?.scrollTo({ left: 0 });
    }
  }, [cover]);
  const go = (next: number): void => {
    const element = track.current;
    if (element !== null) {
      element.scrollTo({ left: next * element.clientWidth, behavior: 'smooth' });
    }
  };
  return (
    <figure
      aria-label="投稿プレビュー"
      className="border-line w-[min(100%,380px)] overflow-hidden rounded-xl border bg-[#000] shadow-[0_20px_60px_rgb(0_0_0/0.45)]"
    >
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        <span className="size-7 rounded-full bg-[conic-gradient(#e8b04a,#d0675c,#8b6fd6,#e8b04a)] p-[2px]">
          <span className="bg-raised block size-full rounded-full border-2 border-black" />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="text-[12.5px] font-semibold">{account}</span>
          {location === null ? null : (
            <span className="text-2xs min-w-0 truncate" title={location}>
              {location}
            </span>
          )}
        </span>
        <span className="text-2xs text-ink-3 ml-auto min-w-0 truncate" title={title}>
          {title}
        </span>
      </div>
      <div className={clsx('relative w-full', ASPECT_CLASS[aspect])}>
        {ids.length === 0 ? (
          <div className="bg-surround text-2xs text-ink-3 grid size-full place-items-center">
            写真なし
          </div>
        ) : (
          <div
            ref={track}
            onScroll={(event) => {
              const element = event.currentTarget;
              setIndex(Math.round(element.scrollLeft / Math.max(1, element.clientWidth)));
            }}
            className="flex size-full snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto overscroll-x-contain"
          >
            {ids.map((id, slide) => (
              <Slide key={id} id={id} photo={photos.get(id)} aspect={aspect} position={slide + 1} />
            ))}
          </div>
        )}
        {ids.length > 1 ? (
          <>
            <span className="tabular text-2xs absolute top-2.5 right-2.5 rounded-full bg-black/65 px-2 leading-5">
              {index + 1}/{ids.length}
            </span>
            {index > 0 ? (
              <button
                type="button"
                aria-label="前の写真"
                onClick={() => go(index - 1)}
                className="absolute top-1/2 left-2 grid size-7 -translate-y-1/2 place-items-center rounded-full bg-white/85 text-black shadow"
              >
                <Icon name="chevronLeft" size={14} />
              </button>
            ) : null}
            {index < ids.length - 1 ? (
              <button
                type="button"
                aria-label="次の写真"
                onClick={() => go(index + 1)}
                className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-full bg-white/85 text-black shadow"
              >
                <Icon name="chevronRight" size={14} />
              </button>
            ) : null}
          </>
        ) : null}
      </div>
      <div className="px-3 pt-2.5 pb-3">
        {ids.length > 1 ? (
          <div aria-hidden="true" className="mb-2 flex justify-center gap-1">
            {ids.map((id, dot) => (
              <span
                key={id}
                className={clsx(
                  'size-1.5 rounded-full transition-colors duration-150',
                  dot === index ? 'bg-[#4b9cf5]' : 'bg-white/25',
                )}
              />
            ))}
          </div>
        ) : null}
        <p className="text-ink line-clamp-3 text-[12.5px] leading-relaxed break-words whitespace-pre-wrap">
          <span className="mr-1.5 font-semibold">{account}</span>
          {caption.length === 0 ? <span className="text-ink-3">キャプションなし</span> : caption}
        </p>
      </div>
    </figure>
  );
}
