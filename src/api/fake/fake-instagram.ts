import type { InstagramSettings } from '../../bindings/InstagramSettings';
import type { InstagramStatus } from '../../bindings/InstagramStatus';
import type { SecretKind } from '../../bindings/SecretKind';
import { fail } from './fake-store';

const AUTHORIZE_URL = 'https://www.instagram.com/oauth/authorize';
const DEMO_USERNAME = 'pictax.demo';
/** Instagram's long-lived tokens last 60 days. */
const TOKEN_DAYS = 60;
const DISCONNECTED: InstagramStatus = { connected: false, username: null, expiresAt: null };

/**
 * Keychain secrets and the Instagram Login flow of `publish::instagram`: the same checks on the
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
    if (settings.appId === '' || settings.redirectUri === '') {
      fail('invalid', '設定で Instagram のアプリ ID とリダイレクト URI を入力してください');
    }
    this.#pendingState = crypto.randomUUID().replaceAll('-', '');
    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set('client_id', settings.appId);
    url.searchParams.set('redirect_uri', settings.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'instagram_business_basic,instagram_business_content_publish');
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
    if ((params.get('code') ?? '').replace(/#_$/u, '') === '') {
      fail('invalid', 'アドレスに認可コードがありません');
    }
    if (!this.#secrets.has('instagramClientSecret')) {
      fail('invalid', '先に設定で Instagram のアプリシークレットを保存してください');
    }
    const expiresAt = new Date(Date.now() + TOKEN_DAYS * 24 * 60 * 60 * 1000).toISOString();
    this.#status = { connected: true, username: DEMO_USERNAME, expiresAt };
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
