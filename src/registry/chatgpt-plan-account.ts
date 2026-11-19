import { OPENAI_CHATGPT_PLAN_PROVIDER_ID } from '../constants.js';
import { addOAuthProviderAccount, type AccountIdentity } from '../account-management.js';
import { resolveProviderOAuthAccountId, resolveProviderOAuthProviderData, saveProviderCredential } from '../env.js';
import { oauthCredentialToKeychainJson, type StoredOAuthCredential } from '../oauth/types.js';
import { loadRegistry } from './io.js';
import { withCredentialMutationLock } from './lock.js';
import type { RegistryProvider } from './types.js';

type PlanAccount = { authRef: string; chatGptAccountId?: string };

function planAuthRefs(provider: RegistryProvider): string[] {
  if (provider.accounts?.length) return provider.accounts.map(account => account.authRef);
  return provider.authRef.startsWith('keyring:') ? [provider.authRef] : [];
}

async function validPlanAccounts(authRefs: string[]): Promise<PlanAccount[]> {
  const accounts: PlanAccount[] = [];
  for (const authRef of authRefs) {
    if (!await resolveProviderOAuthProviderData(authRef)) continue;
    accounts.push({ authRef, chatGptAccountId: await resolveProviderOAuthAccountId(authRef) });
  }
  return accounts;
}

async function replacePlanCredential(authRef: string, credential: StoredOAuthCredential): Promise<void> {
  await withCredentialMutationLock(authRef, async () => {
    if (!await saveProviderCredential(authRef, oauthCredentialToKeychainJson(credential))) {
      throw new Error('Could not save the renewed ChatGPT plan credentials.');
    }
  });
}

/** Because a retired slot must be reused before the pool grows. */
async function signInTarget(authRefs: string[], credential: StoredOAuthCredential): Promise<string | undefined> {
  const valid = await validPlanAccounts(authRefs);
  const sameAccount = credential.accountId
    ? valid.find(account => account.chatGptAccountId === credential.accountId) : undefined;
  return sameAccount?.authRef ?? authRefs.find(authRef => !valid.some(account => account.authRef === authRef));
}

export async function saveChatGptPlanSignIn(
  credential: StoredOAuthCredential,
  persistDefault: () => Promise<RegistryProvider>,
  identity?: AccountIdentity,
): Promise<RegistryProvider> {
  const provider = loadRegistry().providers.find(item => item.id === OPENAI_CHATGPT_PLAN_PROVIDER_ID);
  const authRefs = provider && provider.authRef !== 'none:anonymous' ? planAuthRefs(provider) : [];
  if (!authRefs.length) return persistDefault();
  const target = identity ? undefined : await signInTarget(authRefs, credential);
  if (target) await replacePlanCredential(target, credential);
  else await addOAuthProviderAccount(OPENAI_CHATGPT_PLAN_PROVIDER_ID, oauthCredentialToKeychainJson(credential), undefined, identity);
  return loadRegistry().providers.find(item => item.id === OPENAI_CHATGPT_PLAN_PROVIDER_ID)!;
}
