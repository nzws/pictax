import { toast } from 'sonner';

import type { Backend } from '../../api/backend';
import { attempt, useBackend } from '../../app/backend-context';
import type { LibraryRoot } from '../../bindings/LibraryRoot';
import { folderName } from '../../lib/format';
import { Button } from '../../ui/button';
import { Icon } from '../../ui/icon';

/** Asks for a folder and starts indexing it; the import progress shows in the title bar. */
export async function addLibraryFolder(backend: Backend): Promise<void> {
  const path = await attempt(backend.pickFolder());
  if (path === undefined || path === null) {
    return;
  }
  const root = await attempt(backend.invoke('add_library_root', { path }));
  if (root !== undefined) {
    toast.success(`「${folderName(root.path)}」を読み込み中`);
  }
}

/** Rescans every folder for added, changed and removed files; progress shows in the title bar. */
export async function rescanLibraryFolders(
  backend: Backend,
  roots: readonly LibraryRoot[],
): Promise<void> {
  await Promise.all(
    roots.map((root) => attempt(backend.invoke('rescan_library_root', { rootId: root.id }))),
  );
}

export function EmptyLibrary(): React.JSX.Element {
  const backend = useBackend();
  return (
    <div className="bg-surround grid h-full place-items-center p-8">
      <div className="max-w-sm text-center">
        <Icon name="folderPlus" size={36} className="text-ink-3 mx-auto" />
        <h2 className="mt-3 text-[15px] font-semibold">フォルダを追加</h2>
        <Button
          tone="primary"
          icon="folderPlus"
          className="mt-4"
          onClick={() => {
            void addLibraryFolder(backend);
          }}
        >
          フォルダを選択
        </Button>
      </div>
    </div>
  );
}
