import type { GeneratedLibrary } from './fake-library';

// Worst-case data for the dev-only "最悪ケース" toggle (`?data=worst`). Every value is one a
// real library produces: long Japanese folder names, phone-style file names, missing EXIF,
// emoji in group names, and a library in the thousands.

export const WORST_ROOT_PATH =
  '/Users/aleksandra.wisniewska-kowalczyk/Pictures/2026-09 フィンランド・ラップランド周遊（ヘルシンキ〜ロヴァニエミ〜サーリセルカ）/RAW+JPEG 書き出し済み';

export const WORST_SCALE = 11;

const GROUP_NAMES = [
  'ヘルシンキ大聖堂と元老院広場、トラム3番線の車窓から見えた朝の港',
  '朝',
  'Suomenlinna_fortress_ferry_from_Kauppatori_2026-09-12',
  '🌌 オーロラ 🦌🦌',
  'ロヴァニエミ駅',
  'サンタクロース村（北極線の看板前、家族写真を含む）',
  'Ounasjoki',
  'アークティクム',
  'サーリセルカの森',
  'カウニスパー山頂で見た夕焼けと、遠くに見えるイナリ湖の水面の反射',
  'オーロラ',
  'ログキャビン',
];

function fileName(index: number): string {
  if (index % 37 === 0) {
    return 'a.jpg';
  }
  if (index % 5 === 0) {
    return `IMG_20260912_${String(84_412 + index).padStart(6, '0')}_BURST${String(index).padStart(3, '0')}_COVER.HEIC`;
  }
  return `DSC${String(index).padStart(5, '0')}.ARW.JPG`;
}

/** Rewrites a generated library into the worst realistic shape of the same data. */
export function worstLibrary(library: GeneratedLibrary): GeneratedLibrary {
  const groups = library.groups.map((group, index) => ({
    ...group,
    name: GROUP_NAMES[index % GROUP_NAMES.length] ?? group.name,
  }));
  const photos = library.photos.map((photo, index) => {
    const sparse = index % 3 === 0;
    return {
      ...photo,
      fileName: fileName(index),
      score: index % 4 === 0 ? 0.99 : photo.score,
      detail: {
        ...photo.detail,
        sourcePath: `${WORST_ROOT_PATH}/${fileName(index)}`,
        camera: sparse ? null : 'OM Digital Solutions OM-1 Mark II (firmware 1.2)',
        lens: sparse ? null : 'M.Zuiko Digital ED 12-100mm F4.0 IS PRO with MC-14 teleconverter',
        focalLengthMm: sparse ? null : photo.detail.focalLengthMm,
        aperture: sparse ? null : photo.detail.aperture,
        exposureTime: sparse ? null : '1/32000',
        iso: sparse ? null : 102_400,
        gpsLat: null,
        gpsLon: null,
        fileSize: index % 7 === 0 ? 187_000_000 : photo.detail.fileSize,
      },
    };
  });
  return { photos, groups };
}

export const WORST_CAPTION = `${'フィンランドを北上した10日間の記録。'.repeat(80)}#helsinki #finland #lapland #aurora #northernlights`;

export const WORST_ERROR =
  'staging upload failed: HTTP 403 Forbidden from https://pictax-staging.0f3c9e1a8b2d4e6f.r2.cloudflarestorage.com/2026/09/12/job-17/IMG_20260912_084412_BURST001_COVER.jpg (SignatureDoesNotMatch: The request signature we calculated does not match the signature you provided.)';
