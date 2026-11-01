import type { Aspect } from '../../bindings/Aspect';
import type { Draft } from '../../bindings/Draft';
import type { DraftId } from '../../bindings/DraftId';
import type { DraftPatch } from '../../bindings/DraftPatch';
import type { JobId } from '../../bindings/JobId';
import type { JobSummary } from '../../bindings/JobSummary';
import type { LocationId } from '../../bindings/LocationId';
import type { PhotoId } from '../../bindings/PhotoId';
import type { PublisherKind } from '../../bindings/PublisherKind';
import type { ReviewResolution } from '../../bindings/ReviewResolution';
import { draftIssues, titleError } from '../../lib/caption';
import { draftId, jobId } from '../../lib/ids';
import {
  ACTIVE_STATES,
  CANCELLABLE_STATES,
  RENDERED_STATES,
  WORKING_STATES,
  advance,
  stepsBeforeApproval,
} from './fake-job-steps';
import { FakeLocations } from './fake-locations';
import { fail, now } from './fake-store';
import type { FakeStore } from './fake-store';

interface DraftRecord {
  id: DraftId;
  title: string;
  caption: string;
  aspect: Aspect;
  locationId: LocationId | null;
  photoIds: PhotoId[];
  createdAt: string;
  updatedAt: string;
}

/** Drafts and the publish queue; jobs advance on a timer like the Rust worker. */
export class FakePublishing {
  readonly #store: FakeStore;
  readonly #stepMs: number;
  readonly #publisher: () => PublisherKind;
  readonly #render: (photoId: PhotoId, aspect: Aspect) => string;
  readonly #drafts = new Map<DraftId, DraftRecord>();
  readonly locations: FakeLocations;
  readonly #jobs = new Map<JobId, JobSummary>();
  /** What each job froze from its draft, as `enqueue_draft` snapshots it. */
  readonly #snapshots = new Map<JobId, { photoIds: PhotoId[]; aspect: Aspect }>();
  #nextDraft = 1;
  #nextJob = 1;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    store: FakeStore,
    options: {
      stepMs: number;
      publisher: () => PublisherKind;
      /** Renders one item for a job, like the worker's render step. */
      render: (photoId: PhotoId, aspect: Aspect) => string;
    },
  ) {
    this.#store = store;
    this.locations = new FakeLocations(store);
    const live = (job: JobSummary): PhotoId[] =>
      job.state === 'cancelled' ? [] : (this.#snapshots.get(job.id)?.photoIds ?? []);
    store.postedPhotoIds = () => new Set([...this.#jobs.values()].flatMap((job) => live(job)));
    this.#stepMs = options.stepMs;
    this.#publisher = options.publisher;
    this.#render = options.render;
  }

  /** The job's rendered file for item `index`, or a placeholder for a photo gone from the library. */
  #renderItem(id: JobId, index: number): string {
    const snapshot = this.#snapshots.get(id);
    const photoId = snapshot?.photoIds[index];
    if (snapshot === undefined || photoId === undefined || !this.#store.isAvailable(photoId)) {
      return `/Users/demo/Library/Caches/pictax/renders/job-${id}/${index + 1}.jpg`;
    }
    return this.#render(photoId, snapshot.aspect);
  }

  #draft(id: DraftId): DraftRecord {
    return this.#drafts.get(id) ?? fail('notFound', `下書き ${id} はありません`);
  }

  #activeJobFor(id: DraftId): JobSummary | undefined {
    return [...this.#jobs.values()].find(
      (job) => job.draftId === id && ACTIVE_STATES.has(job.state),
    );
  }

  #view(draft: DraftRecord): Draft {
    // A location deleted from the history reads as none, like `ON DELETE SET NULL`.
    const { locationId: location, ...rest } = draft;
    return {
      ...rest,
      location: this.locations.get(location),
      photoIds: [...draft.photoIds],
      activeJobId: this.#activeJobFor(draft.id)?.id ?? null,
      issues: draftIssues(draft.caption, draft.photoIds, (id) => this.#store.isAvailable(id)),
    };
  }

  listDrafts(): Draft[] {
    return [...this.#drafts.values()]
      .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .map((draft) => this.#view(draft));
  }

  createDraft(title: string, aspect: Aspect, photoIds: PhotoId[]): Draft {
    const stamp = now();
    const draft: DraftRecord = {
      id: draftId(this.#nextDraft),
      title: title.trim() || '無題の下書き',
      caption: '',
      aspect,
      locationId: null,
      photoIds: [...new Set(photoIds)],
      createdAt: stamp,
      updatedAt: stamp,
    };
    this.#nextDraft += 1;
    this.#drafts.set(draft.id, draft);
    this.#store.emit({ type: 'draftsChanged' });
    return this.#view(draft);
  }

  #touch(draft: DraftRecord): Draft {
    draft.updatedAt = now();
    this.#store.emit({ type: 'draftsChanged' });
    return this.#view(draft);
  }

  updateDraft(id: DraftId, patch: DraftPatch): Draft {
    const draft = this.#draft(id);
    const title = patch.title?.trim();
    const titleIssue = title === undefined ? null : titleError(title);
    if (titleIssue !== null) {
      fail('invalid', titleIssue);
    }
    draft.title = title ?? draft.title;
    draft.caption = patch.caption ?? draft.caption;
    draft.aspect = patch.aspect ?? draft.aspect;
    return this.#touch(draft);
  }

  setDraftItems(id: DraftId, photoIds: PhotoId[]): Draft {
    const draft = this.#draft(id);
    draft.photoIds = [...new Set(photoIds)];
    return this.#touch(draft);
  }

  setDraftLocation(id: DraftId, location: LocationId | null): Draft {
    const draft = this.#draft(id);
    if (location !== null) {
      this.locations.touch(location);
    }
    draft.locationId = location;
    return this.#touch(draft);
  }

  deleteDraft(id: DraftId): null {
    this.#draft(id);
    if (this.#activeJobFor(id) !== undefined) {
      fail('conflict', '投稿処理中の下書きは削除できません');
    }
    this.#drafts.delete(id);
    this.#store.emit({ type: 'draftsChanged' });
    return null;
  }

  #job(id: JobId): JobSummary {
    return this.#jobs.get(id) ?? fail('notFound', `ジョブ ${id} はありません`);
  }

  #changed(job: JobSummary): JobSummary {
    job.updatedAt = now();
    this.#store.emit({ type: 'jobChanged', job });
    this.#schedule();
    return structuredClone(job);
  }

  /** Adds a queued job for the draft as it is now, frozen like `enqueue_draft` snapshots it. */
  #addJob(view: Draft, patch: Partial<JobSummary> = {}): JobSummary {
    const stamp = now();
    const itemCount = view.photoIds.length;
    const job: JobSummary = {
      id: jobId(this.#nextJob),
      draftId: view.id,
      title: view.title,
      caption: view.caption,
      locationName: view.location?.name ?? null,
      publisher: this.#publisher(),
      state: 'queued',
      itemCount,
      coverPhotoId: view.photoIds[0] ?? null,
      renderedPaths: [],
      stepsDone: 0,
      stepsTotal: stepsBeforeApproval(itemCount) + 1,
      attemptCount: 1,
      lastError: null,
      mediaId: null,
      permalink: null,
      createdAt: stamp,
      updatedAt: stamp,
      ...patch,
    };
    this.#nextJob += 1;
    this.#jobs.set(job.id, job);
    this.#snapshots.set(job.id, { photoIds: [...view.photoIds], aspect: view.aspect });
    return job;
  }

  enqueue(id: DraftId): JobSummary {
    const draft = this.#view(this.#draft(id));
    if (draft.activeJobId !== null) {
      fail('conflict', 'この下書きはすでに投稿キューにあります');
    }
    if (draft.issues.length > 0) {
      fail('invalid', '下書きに問題があるため投稿キューに追加できません');
    }
    return this.#changed(this.#addJob(draft));
  }

  /** Inserts a job in any state, for the worst-case scenario. */
  seedJob(draft: DraftId, patch: Partial<JobSummary>): void {
    const view = this.#view(this.#draft(draft));
    const job = this.#addJob(view, patch);
    if (RENDERED_STATES.has(job.state)) {
      job.renderedPaths = view.photoIds.map((_, index) => this.#renderItem(job.id, index));
    }
  }

  listJobs(): JobSummary[] {
    return [...this.#jobs.values()].toSorted((left, right) => right.id - left.id);
  }

  approve(id: JobId): JobSummary {
    const job = this.#job(id);
    if (job.state !== 'awaitingApproval') {
      fail('conflict', '公開待ちのジョブだけ公開できます');
    }
    job.state = 'approved';
    return this.#changed(job);
  }

  cancel(id: JobId): JobSummary {
    const job = this.#job(id);
    if (!CANCELLABLE_STATES.has(job.state)) {
      fail('conflict', 'このジョブは取り消せません');
    }
    job.state = 'cancelled';
    return this.#changed(job);
  }

  retry(id: JobId): JobSummary {
    const job = this.#job(id);
    if (job.state !== 'failed') {
      fail('conflict', '失敗したジョブだけ再試行できます');
    }
    job.state = 'queued';
    job.stepsDone = 0;
    job.renderedPaths = [];
    job.lastError = null;
    job.attemptCount += 1;
    return this.#changed(job);
  }

  resolveReview(id: JobId, resolution: ReviewResolution): JobSummary {
    const job = this.#job(id);
    if (job.state !== 'needsReview') {
      fail('conflict', '要確認のジョブではありません');
    }
    if (resolution.kind === 'wasPublished') {
      job.state = 'published';
      job.stepsDone = job.stepsTotal;
      job.mediaId = resolution.mediaId ?? null;
      job.lastError = null;
    } else {
      job.state = 'failed';
      job.lastError = '公開されていないことを確認しました。再試行できます。';
    }
    return this.#changed(job);
  }

  #schedule(): void {
    const working = [...this.#jobs.values()].some((job) => WORKING_STATES.has(job.state));
    if (this.#timer !== null || !working) {
      return;
    }
    this.#timer = setTimeout(() => {
      this.#timer = null;
      for (const job of this.#jobs.values()) {
        if (WORKING_STATES.has(job.state)) {
          advance(job, (index) => this.#renderItem(job.id, index));
          this.#changed(job);
        }
      }
    }, this.#stepMs);
  }
}
