import type { GroupId } from '../../bindings/GroupId';
import type { PhotoDetail } from '../../bindings/PhotoDetail';
import type { PhotoId } from '../../bindings/PhotoId';
import type { RootId } from '../../bindings/RootId';
import { groupId, photoId } from '../../lib/ids';
import type { Scene, Shot } from './fake-images';

/** Deterministic PRNG so every fake library looks the same across reloads and tests. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 1_831_565_813) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface SceneSpec {
  name: string;
  day: string;
  startTime: string;
  count: number;
  gps: [number, number] | null;
  scene: Scene;
}

const DUSK: Scene = {
  skyTop: '#2d3a5c',
  skyBottom: '#e59a6b',
  far: '#4a3f55',
  near: '#231f2b',
  glow: '#ffd8a8',
  horizon: 0.62,
  aurora: null,
};

const HARBOUR: Scene = {
  skyTop: '#6f9cc9',
  skyBottom: '#d7e6ef',
  far: '#58708a',
  near: '#2f4254',
  glow: '#fffbea',
  horizon: 0.58,
  aurora: null,
};

const FOREST: Scene = {
  skyTop: '#a8b8c4',
  skyBottom: '#eef0ea',
  far: '#5d7563',
  near: '#22352a',
  glow: '#ffffff',
  horizon: 0.55,
  aurora: null,
};

const NIGHT: Scene = {
  skyTop: '#060b1d',
  skyBottom: '#14254a',
  far: '#101a2c',
  near: '#05080f',
  glow: '#dfe8ff',
  horizon: 0.7,
  aurora: '#41e0a1',
};

const SNOW: Scene = {
  skyTop: '#c7d6e6',
  skyBottom: '#f5ede4',
  far: '#9fb2c4',
  near: '#e8eef4',
  glow: '#fff4dc',
  horizon: 0.6,
  aurora: null,
};

const WARM_INTERIOR: Scene = {
  skyTop: '#3b2418',
  skyBottom: '#c98a4b',
  far: '#6b3f25',
  near: '#2a170e',
  glow: '#ffe2a6',
  horizon: 0.66,
  aurora: null,
};

const SCENES: SceneSpec[] = [
  {
    name: 'ヘルシンキ大聖堂',
    day: '2026-09-12',
    startTime: '08:42',
    count: 8,
    gps: [60.1704, 24.9522],
    scene: { ...HARBOUR, skyBottom: '#f1efe6' },
  },
  {
    name: 'マーケット広場',
    day: '2026-09-12',
    startTime: '10:15',
    count: 10,
    gps: [60.1675, 24.9536],
    scene: HARBOUR,
  },
  {
    name: 'スオメンリンナ',
    day: '2026-09-12',
    startTime: '13:30',
    count: 12,
    gps: [60.1454, 24.9881],
    scene: { ...HARBOUR, skyTop: '#4f7fae', near: '#3a4a3c' },
  },
  {
    name: 'カンピ礼拝堂',
    day: '2026-09-12',
    startTime: '17:05',
    count: 5,
    gps: null,
    scene: WARM_INTERIOR,
  },
  {
    name: 'ロヴァニエミ駅',
    day: '2026-09-13',
    startTime: '07:50',
    count: 6,
    gps: [66.4985, 25.7108],
    scene: SNOW,
  },
  {
    name: 'サンタクロース村',
    day: '2026-09-13',
    startTime: '11:20',
    count: 9,
    gps: [66.5436, 25.8472],
    scene: { ...SNOW, near: '#c94d3f' },
  },
  {
    name: 'オウナス川の夕暮れ',
    day: '2026-09-13',
    startTime: '18:40',
    count: 14,
    gps: [66.5039, 25.7294],
    scene: DUSK,
  },
  {
    name: 'アークティクム',
    day: '2026-09-13',
    startTime: '20:10',
    count: 7,
    gps: null,
    scene: { ...WARM_INTERIOR, skyBottom: '#8aa3b8' },
  },
  {
    name: 'サーリセルカの森',
    day: '2026-09-14',
    startTime: '09:05',
    count: 16,
    gps: [68.4152, 27.4142],
    scene: FOREST,
  },
  {
    name: 'カウニスパー',
    day: '2026-09-14',
    startTime: '14:25',
    count: 11,
    gps: [68.4229, 27.4472],
    scene: { ...FOREST, skyBottom: '#f0d6b0', glow: '#ffe0b0' },
  },
  {
    name: 'オーロラ',
    day: '2026-09-14',
    startTime: '22:48',
    count: 18,
    gps: [68.4177, 27.4199],
    scene: NIGHT,
  },
  {
    name: 'ログキャビン',
    day: '2026-09-14',
    startTime: '23:55',
    count: 6,
    gps: null,
    scene: WARM_INTERIOR,
  },
];

export const SEED_ROOT_PATH = '/Users/demo/Pictures/Finland 2026';
export const PICKED_ROOT_PATH = '/Users/demo/Pictures/Lapland extras';

export interface FakePhoto {
  id: PhotoId;
  rootId: RootId;
  fileName: string;
  shotAt: string;
  shot: Shot;
  score: number;
  detail: Omit<PhotoDetail, 'summary'>;
}

export interface FakeGroup {
  id: GroupId;
  name: string;
  kind: 'auto' | 'manual';
  photoIds: PhotoId[];
}

export interface GeneratedLibrary {
  photos: FakePhoto[];
  groups: FakeGroup[];
}

const CAMERAS = [
  { camera: 'Sony α7 IV', lens: 'FE 24-70mm F2.8 GM II' },
  { camera: 'Sony α7 IV', lens: 'FE 35mm F1.4 GM' },
  { camera: 'FUJIFILM X-T5', lens: 'XF16-55mmF2.8 R LM WR' },
];

const SHUTTER = ['1/2000', '1/1000', '1/500', '1/250', '1/125', '1/60', '1/15', '4', '8'];

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

interface GenerateOptions {
  rootId: RootId;
  rootPath: string;
  firstPhotoId: number;
  firstGroupId: number;
  /** Selects a subset of scenes and offsets file numbering for a second root. */
  scenes?: readonly number[];
  /** Multiplies every burst, for a library in the thousands. */
  countScale?: number;
  seed: number;
}

/** Builds a realistic library: several days, similar-shot bursts per scene. */
export function generateLibrary(options: GenerateOptions): GeneratedLibrary {
  const random = seededRandom(options.seed);
  const photos: FakePhoto[] = [];
  const groups: FakeGroup[] = [];
  const specs = options.scenes?.flatMap((index) => SCENES.slice(index, index + 1)) ?? SCENES;
  let nextPhoto = options.firstPhotoId;
  let nextGroup = options.firstGroupId;
  for (const spec of specs) {
    const group: FakeGroup = {
      id: groupId(nextGroup),
      name: spec.name,
      kind: 'auto',
      photoIds: [],
    };
    nextGroup += 1;
    const [hour = 0, minute = 0] = spec.startTime.split(':').map(Number);
    let seconds = hour * 3600 + minute * 60;
    const gear = CAMERAS[Math.floor(random() * CAMERAS.length)] ?? CAMERAS[0];
    const portraitBurst = random() < 0.3;
    for (let i = 0; i < spec.count * (options.countScale ?? 1); i += 1) {
      const id = photoId(nextPhoto);
      nextPhoto += 1;
      seconds += 2 + Math.floor(random() * 40);
      const shotAt = `${spec.day}T${pad(Math.floor(seconds / 3600) % 24)}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
      const portrait = portraitBurst ? random() < 0.75 : random() < 0.15;
      const night = spec.scene.aurora !== null;
      photos.push({
        id,
        rootId: options.rootId,
        fileName: `DSC0${String(1000 + id).padStart(4, '0')}.${random() < 0.12 ? 'HEIC' : 'JPG'}`,
        shotAt,
        shot: {
          scene: spec.scene,
          width: portrait ? 4000 : 6000,
          height: portrait ? 6000 : 4000,
          seed: Math.floor(random() * 1000),
        },
        score: Math.round((0.35 + random() * 0.6) * 100) / 100,
        detail: {
          sourcePath: `${options.rootPath}/${spec.day}/DSC0${String(1000 + id).padStart(4, '0')}.JPG`,
          fileSize: 9_000_000 + Math.floor(random() * 9_000_000),
          importError: null,
          camera: gear?.camera ?? null,
          lens: gear?.lens ?? null,
          focalLengthMm: [16, 24, 35, 50, 70][Math.floor(random() * 5)] ?? 35,
          aperture: night ? 1.4 : ([2.8, 4, 5.6, 8][Math.floor(random() * 4)] ?? 4),
          exposureTime: night
            ? (SHUTTER[7 + Math.floor(random() * 2)] ?? '4')
            : (SHUTTER[Math.floor(random() * 6)] ?? '1/250'),
          iso: night ? 3200 : ([100, 200, 400, 800][Math.floor(random() * 4)] ?? 100),
          gpsLat: spec.gps === null ? null : spec.gps[0] + (random() - 0.5) * 0.001,
          gpsLon: spec.gps === null ? null : spec.gps[1] + (random() - 0.5) * 0.001,
        },
      });
      group.photoIds.push(id);
    }
    groups.push(group);
  }
  return { photos, groups };
}
