import { SCREEN_IDS, SHORTCUTS } from '../../app/shortcuts';
import type { ScreenId, Shortcut } from '../../app/shortcuts';
import { useApp } from '../../app/store';
import type { Route } from '../../app/store';
import { Button } from '../../ui/button';
import { Kbd } from '../../ui/kbd';
import { Sheet } from '../../ui/sheet';

function screenOf(route: Route): ScreenId | null {
  return route.kind === 'composer' ? null : route.kind;
}

function ScreenSection({
  screenId,
  current,
}: {
  screenId: ScreenId;
  current: boolean;
}): React.JSX.Element {
  const { title } = SHORTCUTS[screenId];
  const keys: Readonly<Record<string, Shortcut>> = SHORTCUTS[screenId].keys;
  const headingId = `shortcuts-${screenId}`;
  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <h3 className="mb-1.5 flex items-baseline gap-2 text-[12px] font-semibold">
        <span id={headingId}>{title}</span>
        {current ? <span className="text-2xs text-accent font-normal">表示中</span> : null}
      </h3>
      <dl className="flex flex-col">
        {Object.entries(keys).map(([id, shortcut]) => (
          <div
            key={id}
            className="border-line flex min-h-8 items-center justify-between gap-3 border-t py-1"
          >
            <dt className="text-ink-2 min-w-0 text-[12.5px]">{shortcut.label}</dt>
            <dd className="flex flex-wrap justify-end gap-1">
              {shortcut.chords.map((chord) => (
                <Kbd key={chord} chord={chord} />
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Every keyboard shortcut, by screen, printed from the same table the screens bind. */
export function ShortcutSheet(): React.JSX.Element {
  const help = useApp((state) => state.help);
  const setHelp = useApp((state) => state.setHelp);
  const route = useApp((state) => state.route);
  const current = screenOf(route);
  return (
    <Sheet
      open={help === 'shortcuts'}
      onOpenChange={(open) => setHelp(open ? 'shortcuts' : 'closed')}
      title="キーボードショートカット"
      width="w-[680px]"
      footer={
        <Button tone="quiet" onClick={() => setHelp('guide')}>
          使い方ガイドを表示
        </Button>
      }
    >
      <div className="grid grid-cols-2 gap-x-8 gap-y-5">
        {SCREEN_IDS.map((screenId) => (
          <ScreenSection key={screenId} screenId={screenId} current={screenId === current} />
        ))}
      </div>
    </Sheet>
  );
}
