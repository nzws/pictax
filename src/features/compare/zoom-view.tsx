import { useLayoutEffect, useRef } from 'react';

import { useBackend } from '../../app/backend-context';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import { usePreviewPath } from './use-preview-path';

/** The active photo at 100% of the preview's pixels, centred and panned by scrolling. */
export function ZoomView({ photo }: { photo: PhotoSummary }): React.JSX.Element {
  const backend = useBackend();
  const path = usePreviewPath(photo.id);
  const scroller = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (element !== null && path !== null) {
      element.scrollLeft = (element.scrollWidth - element.clientWidth) / 2;
      element.scrollTop = (element.scrollHeight - element.clientHeight) / 2;
    }
  }, [path]);

  return (
    <div ref={scroller} className="bg-well flex flex-1 overflow-auto rounded-md">
      {path === null ? null : (
        <img
          src={backend.fileUrl(path)}
          alt={`${photo.fileName}（100%表示）`}
          draggable={false}
          className="m-auto block max-w-none"
        />
      )}
    </div>
  );
}
