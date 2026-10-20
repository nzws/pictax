import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { openUrl } from '@tauri-apps/plugin-opener';

import type { AppEvent } from '../bindings/AppEvent';
import type { Backend, CommandArgs, CommandName, CommandResult } from './backend';
import { toBackendError } from './backend-error';

/** Event channel name, `events::CHANNEL` in Rust. */
const APP_EVENT_CHANNEL = 'app-event';

async function invokeCommand<K extends CommandName>(
  command: K,
  ...args: CommandArgs<K> extends undefined ? [] : [CommandArgs<K>]
): Promise<CommandResult<K>> {
  try {
    const [payload] = args;
    return await invoke<CommandResult<K>>(command, payload ?? {});
  } catch (error) {
    throw toBackendError(error);
  }
}

export const tauriBackend: Backend = {
  invoke: invokeCommand,
  listen: (handler) =>
    listen<AppEvent>(APP_EVENT_CHANNEL, (event) => {
      handler(event.payload);
    }),
  fileUrl: (path) => convertFileSrc(path),
  pickFolder: async () => {
    const picked = await open({ directory: true, multiple: false, title: '写真フォルダを選択' });
    return typeof picked === 'string' ? picked : null;
  },
  openExternal: async (url) => {
    await openUrl(url);
  },
};
