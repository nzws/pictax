import { useBackend } from '../../app/backend-context';
import type { PhotoSummary } from '../../bindings/PhotoSummary';
import { ACTUAL_VIEW } from '../../lib/zoom';
import type { ZoomView as ZoomState } from '../../lib/zoom';
import { usePreviewPath } from './use-preview-path';
import { ZoomableImage } from './zoomable-image';

/** The active photo alone, opened at 100% of the preview's pixels; wheel zooms, drag pans. */
export function ZoomView({
  photo,
  view,
  onViewChange,
}: {
  photo: PhotoSummary;
  view: ZoomState;
  onViewChange: (view: ZoomState) => void;
}): React.JSX.Element {
  const backend = useBackend();
  const path = usePreviewPath(photo.id);
  return (
    <div className="bg-well flex min-h-0 min-w-0 flex-1 rounded-md">
      {path === null ? null : (
        <ZoomableImage
          src={backend.fileUrl(path)}
          alt={`${photo.fileName}（100%表示）`}
          view={view}
          resetView={ACTUAL_VIEW}
          onViewChange={onViewChange}
        />
      )}
    </div>
  );
}
