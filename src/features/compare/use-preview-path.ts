import { useBackend } from '../../app/backend-context';
import { useBackendQuery } from '../../app/use-backend-query';
import type { PhotoId } from '../../bindings/PhotoId';

/** Path of the large preview the backend renders for viewing and editing. */
export function usePreviewPath(photoId: PhotoId): string | null {
  const backend = useBackend();
  const query = useBackendQuery(
    `preview:${photoId}`,
    () => backend.invoke('get_preview_path', { photoId }),
    [],
  );
  return query.data ?? null;
}
