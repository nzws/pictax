/**
 * Persists the latest wanted value with one write in flight at a time. `desired` is what the
 * user last asked for; `acknowledged` is what the backend last confirmed. A write that finishes
 * while `desired` moved on is followed by another, so the last value asked for is the one
 * stored, whatever order the user changed it in.
 */
export class LatestSaver<T> {
  #desired: T;
  #acknowledged: T;
  #running = false;
  readonly #write: (value: T) => Promise<boolean>;
  readonly #same: (left: T, right: T) => boolean;
  readonly #onAcknowledged: (value: T) => void;

  constructor(options: {
    initial: T;
    write: (value: T) => Promise<boolean>;
    same: (left: T, right: T) => boolean;
    onAcknowledged: (value: T) => void;
  }) {
    this.#desired = options.initial;
    this.#acknowledged = options.initial;
    this.#write = options.write;
    this.#same = options.same;
    this.#onAcknowledged = options.onAcknowledged;
  }

  /** Asks for `value` to be stored once the write in flight, if any, finishes. */
  want(value: T): void {
    this.#desired = value;
    void this.#drain();
  }

  async #drain(): Promise<void> {
    if (this.#running || this.#same(this.#desired, this.#acknowledged)) {
      return;
    }
    this.#running = true;
    const value = this.#desired;
    let written = false;
    try {
      written = await this.#write(value);
    } finally {
      this.#running = false;
    }
    // A failed write stops here; the next `want` tries again.
    if (written) {
      this.#acknowledged = value;
      this.#onAcknowledged(value);
      await this.#drain();
    }
  }
}
