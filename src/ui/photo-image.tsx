import { clsx } from 'clsx';

import { useBackend } from '../app/backend-context';

interface PhotoImageProps {
  /** Absolute cache path from the backend, or null while the thumbnail is being made. */
  path: string | null;
  alt: string;
  fit?: 'contain' | 'cover';
  className?: string;
}

export function PhotoImage({
  path,
  alt,
  fit = 'contain',
  className,
}: PhotoImageProps): React.JSX.Element {
  const backend = useBackend();
  if (path === null) {
    return (
      <div
        aria-hidden="true"
        className={clsx('animate-pulse rounded-[2px] bg-white/5', className)}
      />
    );
  }
  return (
    <img
      src={backend.fileUrl(path)}
      alt={alt}
      draggable={false}
      decoding="async"
      loading="lazy"
      className={clsx(
        'block size-full',
        fit === 'contain' ? 'object-contain' : 'object-cover',
        className,
      )}
    />
  );
}
