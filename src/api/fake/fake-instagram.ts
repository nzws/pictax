import type { InstagramSettings } from '../../bindings/InstagramSettings';
import type { InstagramStatus } from '../../bindings/InstagramStatus';
import type { SecretKind } from '../../bindings/SecretKind';
import { fail } from './fake-store';

const AUTHORIZE_URL = 'https://www.facebook.com/v26.0/dialog/oauth';
const DEMO_USERNAME = 'pictax.demo';
const DISCONNECTED: InstagramStatus = { connected: false, username: null, expiresAt: null };

/**
 * Keychain secrets and the Unified login flow of `publish::instagram`: the same checks on the
 * settings, the sign-in state and the pasted redirect, with a demo account instead of a token.
 */
export class FakeInstagram {
  readonly #secrets = new Set<SecretKind>();
  #pendingState: string | null = null;
  #status: InstagramStatus = DISCONNECTED;

  setSecret(kind: SecretKind, value: string): null {
    if (value.trim() === '') {
      this.#secrets.delete(kind);
    } else {
      this.#secrets.add(kind);
    }
    return null;
  }

  hasSecret(kind: SecretKind): boolean {
    return this.#secrets.has(kind);
  }

  authUrl(settings: InstagramSettings): string {
    if (settings.appId === '' || settings.configId === '' || settings.redirectUri === '') {
      fail('invalid', '設定で Instagram のアプリ ID、構成 ID、リダイレクト URI を入力してください');
    }
    this.#pendingState = crypto.randomUUID().replaceAll('-', '');
    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set('client_id', settings.appId);
    url.searchParams.set('config_id', settings.configId);
    url.searchParams.set('redirect_uri', settings.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('override_default_response_type', 'true');
    url.searchParams.set('state', this.#pendingState);
    return url.toString();
  }

  completeAuth(redirectedUrl: string): InstagramStatus {
    const expected = this.#pendingState;
    this.#pendingState = null;
    if (!URL.canParse(redirectedUrl.trim())) {
      fail('invalid', 'ブラウザが移動した先のアドレスをそのまま貼り付けてください');
    }
    const params = new URL(redirectedUrl.trim()).searchParams;
    if (expected === null || params.get('state') !== expected) {
      fail('invalid', 'pictax から接続を始めてから、移動先のアドレスを貼り付けてください');
    }
    if ((params.get('code') ?? '') === '') {
      fail('invalid', 'アドレスに認可コードがありません');
    }
    if (!this.#secrets.has('instagramClientSecret')) {
      fail('invalid', '先に設定で Instagram のアプリシークレットを保存してください');
    }
    // Unified login issues a business system user token, which never expires.
    this.#status = { connected: true, username: DEMO_USERNAME, expiresAt: null };
    return this.#status;
  }

  status(): InstagramStatus {
    return this.#status;
  }

  logout(): InstagramStatus {
    this.#status = DISCONNECTED;
    return this.#status;
  }
}
