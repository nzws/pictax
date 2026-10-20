import { clsx } from 'clsx';

import { useBackend } from '../../app/backend-context';
import { useBackendQuery } from '../../app/use-backend-query';
import type { JobSummary } from '../../bindings/JobSummary';
import { PhotoImage } from '../../ui/photo-image';

/** The job's cover photo thumbnail; blank when the cover is gone from the library. */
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
    [],
  );
  return (
    <div className={clsx('overflow-hidden bg-white/5', className)}>
      <PhotoImage path={query.data?.summary.thumbPath ?? null} alt="カバー写真" fit="cover" />
    </div>
  );
}
