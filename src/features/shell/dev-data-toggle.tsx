import type { FakeScenario } from '../../api/fake/fake-backend';
import { fakeScenario, isTauri } from '../../api/select-backend';

const OPTIONS: readonly { value: FakeScenario; label: string }[] = [
  { value: 'demo', label: 'デモ' },
  { value: 'worst', label: '最悪ケース' },
  { value: 'empty', label: '空' },
];

/**
 * Dev-only switch between the fake backend's datasets, for checking the UI against worst-case
 * data. Shown once a `?data=` parameter is in the URL; never in a build or the app window.
 */
export function DevDataToggle(): React.JSX.Element | null {
  const shown = new URLSearchParams(globalThis.location.search).has('data');
  if (!import.meta.env.DEV || isTauri() || !shown) {
    return null;
  }
  const current = fakeScenario();
  return (
    <nav
      aria-label="開発用データ"
      className="fixed bottom-12 left-1/2 z-50 flex -translate-x-1/2 gap-0.5 rounded-full bg-neutral-700/90 p-0.5 font-sans text-[11px] shadow-lg"
    >
      {OPTIONS.map((option) => (
        <a
          key={option.value}
          href={`?data=${option.value}`}
          aria-current={option.value === current ? 'page' : undefined}
          className="rounded-full px-2.5 py-1 text-neutral-200 aria-[current=page]:bg-white aria-[current=page]:text-neutral-900"
        >
          {option.label}
        </a>
      ))}
    </nav>
  );
}
