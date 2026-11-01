import { Switch } from '@base-ui/react/switch';
import { useState } from 'react';
import { toast } from 'sonner';

import { attempt, useBackend } from '../../app/backend-context';
import { useApp } from '../../app/store';
import { useBackendQuery } from '../../app/use-backend-query';
import type { PublisherKind } from '../../bindings/PublisherKind';
import type { SecretKind } from '../../bindings/SecretKind';
import type { Settings } from '../../bindings/Settings';
import { Button } from '../../ui/button';
import { Segmented } from '../../ui/segmented';
import { Sheet } from '../../ui/sheet';
import { InstagramAccount } from './instagram-account';
import { Field, NumberField, Row, SecretField, SettingsGroup, TextField } from './settings-fields';
import { useSecrets } from './use-secrets';

const FORM_ID = 'settings-form';

const PUBLISHERS = [
  { value: 'mock', label: 'モック' },
  { value: 'instagram', label: 'Instagram' },
] as const;

function ExportGroup({
  draft,
  set,
}: {
  draft: Settings;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
}): React.JSX.Element {
  return (
    <SettingsGroup title="書き出し">
      <NumberField
        label="並列処理数"
        value={draft.renderConcurrency}
        min={1}
        max={8}
        onChange={(value) => set('renderConcurrency', value)}
      />
      <NumberField
        label="JPEG 画質"
        value={draft.jpegQuality}
        min={1}
        max={100}
        onChange={(value) => set('jpegQuality', value)}
      />
      <NumberField
        label="書き出し幅"
        hint="320〜1440"
        value={draft.exportWidth}
        min={320}
        max={1440}
        unit="px"
        onChange={(value) => set('exportWidth', value)}
      />
      <Field label="EXIF（位置情報など）">
        {(id) => (
          <div className="text-ink-2 flex items-center gap-2.5 text-[12px]">
            <Switch.Root
              id={id}
              checked={draft.stripExif}
              onCheckedChange={(checked) => set('stripExif', checked)}
              className="data-checked:bg-accent relative h-[18px] w-8 rounded-full bg-white/15 transition-colors duration-150"
            >
              <Switch.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-white shadow transition-transform duration-150 ease-(--ease-out) data-checked:translate-x-[16px]" />
            </Switch.Root>
            {draft.stripExif ? '書き出し時に削除' : '保持'}
          </div>
        )}
      </Field>
    </SettingsGroup>
  );
}

function SettingsForm({
  initial,
  onSaved,
}: {
  initial: Settings;
  onSaved: () => void;
}): React.JSX.Element {
  const backend = useBackend();
  const [draft, setDraft] = useState(initial);
  const secrets = useSecrets();
  const set = <K extends keyof Settings>(key: K, value: Settings[K]): void => {
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const staging = (patch: Partial<Settings['staging']>): void => {
    set('staging', { ...draft.staging, ...patch });
  };
  /** Stores the settings and any typed secrets, keeping the dialog open. */
  const persist = async (): Promise<boolean> => {
    const saved = await attempt(backend.invoke('update_settings', { settings: draft }));
    return saved !== undefined && (await secrets.persist());
  };
  const save = async (): Promise<void> => {
    if (await persist()) {
      toast.success('設定を保存しました');
      onSaved();
    }
  };
  const secretField = (kind: SecretKind, label: string): React.JSX.Element => (
    <SecretField
      label={label}
      value={secrets.typed[kind]}
      stored={secrets.stored[kind]}
      onChange={(value) => secrets.type(kind, value)}
      onRemove={() => {
        void secrets.remove(kind, label);
      }}
    />
  );
  return (
    <form
      id={FORM_ID}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <SettingsGroup title="投稿" note="モックは書き出しまでを実行し、Instagram へは送信しません。">
        <Row label="投稿先">
          <Segmented<PublisherKind>
            label="投稿先"
            className="w-64"
            value={draft.publisher}
            onChange={(publisher) => set('publisher', publisher)}
            options={PUBLISHERS}
          />
        </Row>
      </SettingsGroup>
      <ExportGroup draft={draft} set={set} />
      <SettingsGroup title="自動グループ分け" note="次回のグループ分けから適用されます。">
        <NumberField
          label="撮影間隔の上限"
          value={draft.groupTimeGapSecs}
          min={1}
          max={86_400}
          unit="秒"
          onChange={(value) => set('groupTimeGapSecs', value)}
        />
        <NumberField
          label="撮影地点の距離の上限"
          value={draft.groupDistanceM}
          min={1}
          max={100_000}
          unit="m"
          onChange={(value) => set('groupDistanceM', value)}
        />
        <NumberField
          label="類似度のしきい値"
          hint="dHash ハミング距離"
          value={draft.groupHashDistance}
          min={0}
          max={64}
          onChange={(value) => set('groupHashDistance', value)}
        />
      </SettingsGroup>
      <SettingsGroup
        title="ステージング"
        note="Instagram が画像を取得するための公開 HTTPS ストレージ（S3 互換）。シークレットはキーチェーンに保存されます。"
      >
        <TextField
          label="エンドポイント"
          value={draft.staging.endpoint}
          placeholder="https://<account>.r2.cloudflarestorage.com"
          onChange={(endpoint) => staging({ endpoint })}
        />
        <TextField
          label="バケット"
          value={draft.staging.bucket}
          placeholder="pictax-staging"
          onChange={(bucket) => staging({ bucket })}
        />
        <TextField
          label="リージョン"
          value={draft.staging.region}
          placeholder="auto"
          onChange={(region) => staging({ region })}
        />
        <TextField
          label="アクセスキー ID"
          value={draft.staging.accessKeyId}
          placeholder=""
          onChange={(accessKeyId) => staging({ accessKeyId })}
        />
        <TextField
          label="公開 URL"
          value={draft.staging.publicBaseUrl}
          placeholder="https://media.example.com"
          onChange={(publicBaseUrl) => staging({ publicBaseUrl })}
        />
        {secretField('stagingSecretAccessKey', 'シークレットアクセスキー')}
      </SettingsGroup>
      <SettingsGroup
        title="Instagram"
        note="Meta for Developers で作成したアプリの情報。構成 ID は「API setup with Unified login」に表示されます。アプリシークレットとアクセストークンはキーチェーンに保存されます。"
      >
        <TextField
          label="アプリ ID"
          value={draft.instagram.appId}
          placeholder=""
          onChange={(appId) => set('instagram', { ...draft.instagram, appId })}
        />
        <TextField
          label="構成 ID"
          value={draft.instagram.configId}
          placeholder=""
          onChange={(configId) => set('instagram', { ...draft.instagram, configId })}
        />
        <TextField
          label="リダイレクト URI"
          value={draft.instagram.redirectUri}
          placeholder="https://example.com/callback"
          onChange={(redirectUri) => set('instagram', { ...draft.instagram, redirectUri })}
        />
        {secretField('instagramClientSecret', 'アプリシークレット')}
        <InstagramAccount prepare={persist} />
      </SettingsGroup>
    </form>
  );
}

export function SettingsDialog(): React.JSX.Element {
  const backend = useBackend();
  const open = useApp((state) => state.settingsOpen);
  const setOpen = useApp((state) => state.setSettingsOpen);
  const settings = useBackendQuery(
    `settings:${open ? 'open' : 'closed'}`,
    () => backend.invoke('get_settings'),
    [],
  );
  return (
    <Sheet
      open={open}
      onOpenChange={setOpen}
      title="設定"
      width="w-[620px]"
      footer={
        <>
          <Button onClick={() => setOpen(false)}>キャンセル</Button>
          <Button
            tone="primary"
            type="submit"
            form={FORM_ID}
            disabled={settings.data === undefined}
          >
            保存
          </Button>
        </>
      }
    >
      {settings.data === undefined ? (
        <p className="text-ink-3 text-[12px]">読み込み中</p>
      ) : (
        <SettingsForm key={String(open)} initial={settings.data} onSaved={() => setOpen(false)} />
      )}
    </Sheet>
  );
}
