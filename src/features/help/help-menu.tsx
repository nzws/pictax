import { Menu } from '@base-ui/react/menu';

import { SHORTCUTS, ariaKeyshortcuts, useShortcuts } from '../../app/shortcuts';
import { useApp } from '../../app/store';
import { Icon } from '../../ui/icon';
import { KeyHint } from '../../ui/kbd';

const ITEM =
  'flex h-7 cursor-default items-center gap-2 rounded-md px-2.5 text-[12.5px] text-ink-2 outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-ink';

/** Shortcuts that work on every screen: `?` opens the shortcut list. */
export function GlobalShortcuts(): null {
  const setHelp = useApp((state) => state.setHelp);
  useShortcuts('global', { help: () => setHelp('shortcuts') });
  return null;
}

/** The title bar's help button: the guide again, or the shortcut list. */
export function HelpMenu(): React.JSX.Element {
  const setHelp = useApp((state) => state.setHelp);
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label="ヘルプ"
        title="ヘルプ"
        className="press text-ink-2 hover:text-ink data-popup-open:text-ink inline-grid size-7 shrink-0 place-items-center rounded-md transition-[background-color,color,transform] duration-150 ease-(--ease-out) hover:bg-white/6 data-popup-open:bg-white/6"
      >
        <Icon name="help" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4} align="end" className="z-50">
          <Menu.Popup className="border-line-strong bg-raised min-w-56 origin-(--transform-origin) rounded-lg border p-1 shadow-[0_12px_40px_rgb(0_0_0/0.5)] transition-[opacity,scale] duration-150 ease-(--ease-out) data-ending-style:opacity-0 data-starting-style:opacity-0 motion-safe:data-ending-style:scale-97 motion-safe:data-starting-style:scale-97">
            <Menu.Item className={ITEM} onClick={() => setHelp('guide')}>
              <Icon name="help" size={15} className="shrink-0 opacity-80" />
              使い方ガイド
            </Menu.Item>
            <Menu.Item
              className={ITEM}
              aria-keyshortcuts={ariaKeyshortcuts(SHORTCUTS.global.keys.help)}
              onClick={() => setHelp('shortcuts')}
            >
              <Icon name="keyboard" size={15} className="shrink-0 opacity-80" />
              キーボードショートカット
              <KeyHint shortcut={SHORTCUTS.global.keys.help} />
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
