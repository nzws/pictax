import type { ReactNode } from 'react';

import { SHORTCUTS } from '../../app/shortcuts';
import type { Shortcut } from '../../app/shortcuts';
import { Kbd } from '../../ui/kbd';
import {
  CompareStage,
  DraftStage,
  EditStage,
  FolderStage,
  LibraryStage,
  QueueStage,
} from './guide-stages';

export interface GuideStep {
  title: string;
  body: string;
  /** A miniature of the screen the step is about. */
  Stage: () => React.JSX.Element;
  /** Keys worth learning on this screen, taken from the shortcut table. */
  keys?: readonly Shortcut[];
  note?: ReactNode;
}

const { library, compare, editor, global } = SHORTCUTS;

/** The workflow in the order it is done, one screen per step. */
export const STEPS: readonly GuideStep[] = [
  {
    title: 'フォルダの追加',
    body: 'サイドバーの「フォルダ」の ＋ から写真のフォルダを追加します。読み込み済みの写真から順に表示し、進み具合はタイトルバーに表示します。元の写真は変更しません。',
    Stage: FolderStage,
  },
  {
    title: 'ライブラリ',
    body: '左の一覧でフォルダ・撮影日・グループを選ぶと、中央に写真を表示します。撮影時刻と見た目が近い写真はグループにまとまります。採用した写真は「採用した写真」で一覧できます。',
    Stage: LibraryStage,
    keys: [library.keys.move, library.keys.open],
  },
  {
    title: '比較と選定',
    body: 'グループの写真を並べて比べ、残す写真を決めます。判定と星はキーボードだけで付けられます。',
    Stage: CompareStage,
    keys: [
      compare.keys.pick,
      compare.keys.reject,
      compare.keys.unreview,
      compare.keys.rate,
      compare.keys.zoom,
      compare.keys.edit,
    ],
  },
  {
    title: '編集',
    body: '切り抜き・傾き・色を調整します。編集内容は写真ごとに保存し、元の写真には書き込みません。',
    Stage: EditStage,
    keys: [
      editor.keys.showOriginal,
      editor.keys.autoStraighten,
      editor.keys.grid,
      editor.keys.undo,
      editor.keys.redo,
    ],
  },
  {
    title: '下書きとキャプション',
    body: '採用した写真から下書きを作成し、並び順・アスペクト比・キャプションを設定します。1枚目が投稿のカバーになります。',
    Stage: DraftStage,
  },
  {
    title: '投稿キューと承認',
    body: '「投稿キューへ」で書き出しと転送を始めます。準備が終わると承認待ちになり、Instagram への公開は確認ダイアログで「公開する」を選んだときだけ行います。',
    Stage: QueueStage,
    note: (
      <>
        <p className="border-line bg-well text-ink-2 rounded-md border px-3 py-2 text-[12px]">
          設定の投稿先が「モック」の間は書き出しまでを実行し、Instagram へは送信しません。
        </p>
        <p className="text-ink-3 mt-2.5 text-[12px]">
          このガイドはタイトルバーのヘルプから、ショートカット一覧は
          <Kbd chord={global.keys.help.chords[0]} className="mx-1 align-[-3px]" />
          キーでも表示できます。
        </p>
      </>
    ),
  },
];

function isDigitRange(chords: readonly string[]): boolean {
  return chords.length > 2 && chords.every((chord) => /^\d$/u.test(chord));
}

/** A shortcut as key caps and its label; a run of digits prints as `0 – 5`. */
export function GuideKey({ shortcut }: { shortcut: Shortcut }): React.JSX.Element {
  const { chords } = shortcut;
  return (
    <li className="flex items-center gap-1.5">
      <span className="flex items-center gap-0.5">
        {isDigitRange(chords) ? (
          <>
            <Kbd chord={chords[0] ?? ''} />
            <span className="text-ink-3 text-[11px]">–</span>
            <Kbd chord={chords.at(-1) ?? ''} />
          </>
        ) : (
          chords.map((chord) => <Kbd key={chord} chord={chord} />)
        )}
      </span>
      <span className="text-ink-2 text-[12px]">{shortcut.label}</span>
    </li>
  );
}
