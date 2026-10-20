import type { ReactNode } from 'react';

import { SHORTCUTS } from '../../app/shortcuts';
import type { Adjustments } from '../../bindings/Adjustments';
import type { CropAspect } from '../../bindings/CropAspect';
import type { EditRecipe } from '../../bindings/EditRecipe';
import { isNeutral, NEUTRAL_ADJUSTMENTS } from '../../lib/color';
import { turnRecipe, withAspect } from '../../lib/geometry';
import type { Size } from '../../lib/geometry';
import { DEFAULT_RECIPE, sameRecipe } from '../../lib/recipe';
import { Button } from '../../ui/button';
import { Segmented } from '../../ui/segmented';
import { SliderField } from '../../ui/slider-field';
import type { AutoStraighten } from './use-auto-straighten';
import type { RecipeEditor, SaveState } from './use-recipe-editor';

type AspectKey = 'original' | 'free' | 'portrait' | 'square' | 'landscape';

const ASPECTS: Record<AspectKey, CropAspect> = {
  original: { kind: 'original' },
  free: { kind: 'free' },
  portrait: { kind: 'fixed', aspect: 'portrait' },
  square: { kind: 'fixed', aspect: 'square' },
  landscape: { kind: 'fixed', aspect: 'landscape' },
};

const ASPECT_OPTIONS = [
  { value: 'original', label: '元の比率' },
  { value: 'free', label: '自由' },
  { value: 'portrait', label: '4:5', title: '4:5（縦長）' },
  { value: 'square', label: '1:1', title: '1:1（正方形）' },
  { value: 'landscape', label: '1.91:1', title: '1.91:1（横長）' },
] as const;

function aspectKey(aspect: CropAspect): AspectKey {
  return aspect.kind === 'fixed' ? aspect.aspect : aspect.kind;
}

interface AdjustmentSpec {
  key: keyof Adjustments;
  label: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
}

const signed = (value: number): string => (value > 0 ? `+${value}` : String(value));

const ADJUSTMENTS: readonly AdjustmentSpec[] = [
  {
    key: 'exposure',
    label: '露出',
    min: -3,
    max: 3,
    step: 0.05,
    format: (value) => `${value > 0 ? '+' : ''}${value.toFixed(2)} EV`,
  },
  { key: 'contrast', label: 'コントラスト', min: -100, max: 100, step: 1, format: signed },
  { key: 'saturation', label: '彩度', min: -100, max: 100, step: 1, format: signed },
  { key: 'temperature', label: '色温度', min: -100, max: 100, step: 1, format: signed },
];

const SAVE_LABEL: Record<SaveState, string> = {
  loading: '読み込み中',
  saving: '保存中…',
  saved: '保存済み',
};

/** Snaps to the slider step without float noise such as 0.15000000000000002. */
function snap(value: number, step: number): number {
  return Number((Math.round(value / step) * step).toFixed(4));
}

function PanelSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <section className="border-line border-b px-4 py-4">
      <h2 className="text-ink-2 mb-3 text-[12px] font-semibold">{title}</h2>
      <div className="flex flex-col gap-3.5">{children}</div>
    </section>
  );
}

/** Crop, rotation and colour controls; sliders preview live and record one step per drag. */
export function EditPanel({
  editor,
  source,
  autoStraighten,
  onStraightening,
}: {
  editor: RecipeEditor;
  source: Size;
  autoStraighten: AutoStraighten;
  /** The straighten slider is being dragged or adjusted from the keyboard. */
  onStraightening: (active: boolean) => void;
}): React.JSX.Element {
  const { recipe } = editor;
  const setAdjustment = (key: keyof Adjustments, value: number, record: boolean): void => {
    const next: EditRecipe = { ...recipe, adjustments: { ...recipe.adjustments, [key]: value } };
    if (record) {
      editor.apply(next);
    } else {
      editor.preview(next);
    }
  };
  return (
    <aside
      aria-label="編集"
      className="border-line bg-chrome flex min-h-0 flex-col overflow-y-auto border-l"
    >
      <PanelSection title="切り抜きと角度">
        <Segmented<AspectKey>
          label="縦横比"
          options={ASPECT_OPTIONS}
          value={aspectKey(recipe.aspect)}
          onChange={(key) => editor.apply(withAspect(recipe, ASPECTS[key], source))}
        />
        <div className="flex gap-1.5">
          <Button
            icon="rotateCcw"
            className="flex-1"
            onClick={() => editor.apply(turnRecipe(recipe, source, -1))}
          >
            左に90°
          </Button>
          <Button
            icon="rotateCw"
            className="flex-1"
            onClick={() => editor.apply(turnRecipe(recipe, source, 1))}
          >
            右に90°
          </Button>
        </div>
        <SliderField
          label="傾き補正"
          value={recipe.straightenDeg}
          min={-45}
          max={45}
          step={0.1}
          neutral={0}
          format={(value) => `${value > 0 ? '+' : ''}${value.toFixed(1)}°`}
          onChange={(value) => editor.preview({ ...recipe, straightenDeg: snap(value, 0.1) })}
          onCommit={() => editor.commit()}
          onReset={() => editor.apply({ ...recipe, straightenDeg: 0 })}
          onActiveChange={onStraightening}
          action={
            <Button
              size="sm"
              tone="quiet"
              icon="level"
              shortcut={SHORTCUTS.editor.keys.autoStraighten}
              aria-busy={autoStraighten.busy}
              className="aria-busy:text-ink-3 -my-1 aria-busy:cursor-progress aria-busy:[&_svg]:animate-pulse"
              onClick={() => autoStraighten.run()}
            >
              自動
            </Button>
          }
        />
      </PanelSection>
      <PanelSection title="調整">
        {ADJUSTMENTS.map((spec) => (
          <SliderField
            key={spec.key}
            label={spec.label}
            value={recipe.adjustments[spec.key]}
            min={spec.min}
            max={spec.max}
            step={spec.step}
            neutral={0}
            format={spec.format}
            onChange={(value) => setAdjustment(spec.key, snap(value, spec.step), false)}
            onCommit={() => editor.commit()}
            onReset={() => setAdjustment(spec.key, 0, true)}
          />
        ))}
      </PanelSection>
      <div className="mt-auto flex items-center justify-between gap-2 px-4 py-3">
        <output className="text-2xs text-ink-3">{SAVE_LABEL[editor.saveState]}</output>
        <div className="flex gap-1.5">
          <Button
            disabled={isNeutral(recipe.adjustments)}
            onClick={() => editor.apply({ ...recipe, adjustments: NEUTRAL_ADJUSTMENTS })}
          >
            調整をリセット
          </Button>
          <Button
            tone="danger"
            disabled={sameRecipe(recipe, DEFAULT_RECIPE)}
            onClick={() => editor.apply(DEFAULT_RECIPE)}
          >
            すべてリセット
          </Button>
        </div>
      </div>
    </aside>
  );
}
