import type { ErrorKind } from '../bindings/ErrorKind';

const ERROR_KINDS: ReadonlySet<string> = new Set<ErrorKind>([
  'internal',
  'notFound',
  'invalid',
  'conflict',
  'publish',
  'notImplemented',
]);

function isErrorKind(value: unknown): value is ErrorKind {
  return typeof value === 'string' && ERROR_KINDS.has(value);
}

/** A failed backend command, parsed from the `ErrorPayload` that crosses IPC. */
export class BackendError extends Error {
  readonly kind: ErrorKind;

  constructor(kind: ErrorKind, message: string) {
    super(message);
    this.name = 'BackendError';
    this.kind = kind;
  }
}

/** Turns whatever an `invoke` rejected with into a `BackendError`. */
export function toBackendError(raw: unknown): BackendError {
  if (raw instanceof BackendError) {
    return raw;
  }
  if (typeof raw === 'object' && raw !== null && 'kind' in raw && 'message' in raw) {
    const { kind, message } = raw;
    if (isErrorKind(kind) && typeof message === 'string') {
      return new BackendError(kind, message);
    }
  }
  if (raw instanceof Error) {
    return new BackendError('internal', raw.message);
  }
  return new BackendError('internal', typeof raw === 'string' ? raw : JSON.stringify(raw));
}

const KIND_LABEL: Record<ErrorKind, string> = {
  internal: '内部エラー',
  notFound: '見つかりません',
  invalid: '入力が正しくありません',
  conflict: '現在の状態では実行できません',
  publish: '投稿エラー',
  notImplemented: '未対応の操作です',
};

/** One line for a toast: what kind of failure, then the backend's detail. */
export function describeError(error: unknown): string {
  const parsed = toBackendError(error);
  return `${KIND_LABEL[parsed.kind]}: ${parsed.message}`;
}
