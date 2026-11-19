import type { StoredOAuthCredential } from '../../src/oauth/types.js';

export const CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';

export function planAccountId(name: string): string {
  return 'chatgpt-account-' + name;
}

export function planCredential(access: string, name: string, partial: Partial<StoredOAuthCredential> = {}): StoredOAuthCredential {
  return {
    type: 'oauth',
    access,
    refresh: 'fixture-plan-refresh',
    expires: Date.now() + 3_600_000,
    accountId: planAccountId(name),
    providerData: { clientId: CODEX_CLIENT_ID },
    ...partial,
  };
}

export function retiredSignInCredential(access: string, name: string): StoredOAuthCredential {
  const clientId = 'oaiapp_' + name;
  return {
    type: 'oauth',
    access,
    refresh: 'fixture-retired-refresh',
    expires: Date.now() + 3_600_000,
    accountId: clientId,
    providerData: {
      clientId,
      subject: name,
      hostId: 'urn:uuid:123e4567-e89b-42d3-a456-426614174000',
      scopes: ['chatgpt.tokens.use.direct'],
    },
  };
}
