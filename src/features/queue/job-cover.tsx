import { clsx } from 'clsx';

import { useBackend } from '../../app/backend-context';
import { useBackendQuery } from '../../app/use-backend-query';
import type { JobSummary } from '../../bindings/JobSummary';
import { Icon } from '../../ui/icon';
import { PhotoImage } from '../../ui/photo-image';

/**
 * The job's cover as it will be posted: its rendered file once the job has rendered it, the
 * photo's thumbnail before that, and a still placeholder when the photo is gone.
 */
export function JobCover({
  job,
  className,
}: {
  job: JobSummary;
  className?: string;
}): React.JSX.Element {
  const backend = useBackend();
  const [rendered] = job.renderedPaths;
  const cover = job.coverPhotoId;
  const query = useBackendQuery(
    `cover:${cover ?? 'none'}`,
    () =>
      cover === null ? Promise.resolve(null) : backend.invoke('get_photo', { photoId: cover }),
    ['photosChanged'],
  );
  const missing =
    rendered === undefined &&
    (query.status === 'error' || (query.status === 'ready' && query.data === null));
  return (
    <div className={clsx('overflow-hidden bg-white/5', className)}>
      {missing ? (
        <div className="text-ink-3 grid size-full place-items-center">
          <Icon name="photo" size={18} />
          <span className="sr-only">カバー写真なし</span>
        </div>
      ) : (
        <PhotoImage
          path={rendered ?? query.data?.summary.thumbPath ?? null}
          alt="カバー写真"
          fit="cover"
        />
      )}
    </div>
  );
}
