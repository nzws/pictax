import { clsx } from 'clsx';

import { useBackend } from '../../app/backend-context';
import { useBackendQuery } from '../../app/use-backend-query';
import type { JobSummary } from '../../bindings/JobSummary';
import { Icon } from '../../ui/icon';
import { PhotoImage } from '../../ui/photo-image';

/** The job's cover photo; a still placeholder when the photo is gone from the library. */
export function JobCover({
  job,
  className,
}: {
  job: JobSummary;
  className?: string;
}): React.JSX.Element {
  const backend = useBackend();
  const cover = job.coverPhotoId;
  const query = useBackendQuery(
    `cover:${cover ?? 'none'}`,
    () =>
      cover === null ? Promise.resolve(null) : backend.invoke('get_photo', { photoId: cover }),
    ['photosChanged'],
  );
  const missing = query.status === 'error' || (query.status === 'ready' && query.data === null);
  return (
    <div className={clsx('overflow-hidden bg-white/5', className)}>
      {missing ? (
        <div className="text-ink-3 grid size-full place-items-center">
          <Icon name="photo" size={18} />
          <span className="sr-only">カバー写真なし</span>
        </div>
      ) : (
        <PhotoImage path={query.data?.summary.thumbPath ?? null} alt="カバー写真" fit="cover" />
      )}
    </div>
  );
}
