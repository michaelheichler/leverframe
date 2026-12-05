import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  RECOVERY_COOLDOWN_MS,
  RESERVATION_TTL_MS,
  confirmRecovery,
  recordObservation,
  releaseReservation,
  reserveAccount,
  type PoolKey,
  type ReserveResult,
  type Reservation,
} from '../src/account-pool.js';
import { startProxyCatalog, type ProxyRoute } from '../src/proxy.js';
import { saveRegistry } from '../src/registry/io.js';
import { messageResponse, quotaResponse, startNativeUpstream } from './fixtures/account-pool-proxy.js';

let home: string;
let previousHome: string | undefined;
let previousAlpha: string | undefined;

function pool(): PoolKey {
  return { providerId: 'anthropic-api', modelId: 'model-fixture', billingType: 'api' };
}

function reservation(result: ReserveResult): Reservation {
  if (result.kind !== 'reserved') throw new Error('Expected an account reservation');
  return result.reservation;
}

function route(upstreamUrl: string): ProxyRoute {
  return {
    aliasId: 'anthropic-api__claude-native-fixture', realModelId: 'claude-native-fixture',
    displayName: 'Native fixture model', upstreamUrl, apiKey: process.env.ROUTE_SNAPSHOT_FIXTURE ?? '',
    modelFormat: 'anthropic', npm: '@ai-sdk/anthropic', providerId: 'anthropic-api', authType: 'api',
  };
}

function saveSingleAccount(): void {
  saveRegistry({
    schemaVersion: 1,
    providers: [{
      id: 'anthropic-api', templateId: 'anthropic-api', name: 'Anthropic API', enabled: true,
      authType: 'api', authRef: 'env:ACCOUNT_ALPHA_FIXTURE', api: {}, addedAt: '2026-01-01',
      accounts: [{ id: 'alpha', authRef: 'env:ACCOUNT_ALPHA_FIXTURE', enabled: true }],
    }],
  });
}

function postMessages(port: number, token: string): Promise<{ status: number; body: string }> {
  const payload = JSON.stringify({
    model: 'anthropic-api__claude-native-fixture', max_tokens: 20,
    messages: [{ role: 'user', content: 'fixture request' }], stream: false,
  });
  return new Promise((resolve, reject) => {
    const request = http.request({
      hostname: '127.0.0.1', port, path: '/v1/messages', method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`, 'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('end', () => resolve({
        status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    request.on('error', reject);
    request.end(payload);
  });
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'leverframe-account-pool-recovery-'));
  previousHome = process.env.LEVERFRAME_HOME;
  previousAlpha = process.env.ACCOUNT_ALPHA_FIXTURE;
  process.env.LEVERFRAME_HOME = home;
  process.env.ACCOUNT_ALPHA_FIXTURE = 'alpha-local-credential';
  vi.stubEnv('ROUTE_SNAPSHOT_FIXTURE', 'route-snapshot-credential');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (previousHome === undefined) delete process.env.LEVERFRAME_HOME;
  else process.env.LEVERFRAME_HOME = previousHome;
  if (previousAlpha === undefined) delete process.env.ACCOUNT_ALPHA_FIXTURE;
  else process.env.ACCOUNT_ALPHA_FIXTURE = previousAlpha;
  rmSync(home, { recursive: true, force: true });
});

it('uses a successful unknown-reset probe for the immediate follow-up request', async () => {
  saveSingleAccount();
  let now = 1_800_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  let calls = 0;
  const upstream = await startNativeUpstream((_call, response) => {
    calls += 1;
    if (calls === 1) quotaResponse(response, null);
    else messageResponse(response);
  });
  const proxy = await startProxyCatalog([route(`http://127.0.0.1:${upstream.port}`)], 'anthropic-api__claude-native-fixture');

  try {
    const rejected = await postMessages(proxy.port, proxy.token);
    now += 60_000;
    const probe = await postMessages(proxy.port, proxy.token);
    const followup = await postMessages(proxy.port, proxy.token);

    expect(rejected.status).toBe(429);
    expect(probe.status).toBe(200);
    expect(followup.status).toBe(200);
    expect(calls).toBe(3);
  } finally {
    await proxy.close();
    await upstream.close();
  }
});

it('forwards a real request after the cooldown even when headers report a reset one day ahead', async () => {
  saveSingleAccount();
  let now = 1_800_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  const dayAhead = new Date(now + 86_400_000).toISOString();
  let calls = 0;
  const upstream = await startNativeUpstream((_call, response) => {
    calls += 1;
    if (calls === 1) quotaResponse(response, dayAhead);
    else messageResponse(response);
  });
  const proxy = await startProxyCatalog([route(`http://127.0.0.1:${upstream.port}`)], 'anthropic-api__claude-native-fixture');

  try {
    const rejected = await postMessages(proxy.port, proxy.token);
    now += RECOVERY_COOLDOWN_MS;
    const probe = await postMessages(proxy.port, proxy.token);

    expect(rejected.status).toBe(429);
    expect(probe.status).toBe(200);
    expect(calls).toBe(2);
  } finally {
    await proxy.close();
    await upstream.close();
  }
});

it('keeps a newer rejection after an older recovery probe succeeds', async () => {
  const poolKey = pool();
  const probeTime = 100 + RECOVERY_COOLDOWN_MS;
  const accounts = [{ id: 'alpha', enabled: true }];
  await recordObservation({
    pool: poolKey,
    observation: {
      accountId: 'alpha', scope: { kind: 'pool' }, source: 'anthropic:rejection',
      observedAt: 100, status: 'rate_limited',
    },
    now: 100,
  });
  const probe = reservation(await reserveAccount({
    pool: poolKey, accounts, balancing: false, now: probeTime,
  }));
  await recordObservation({
    pool: poolKey,
    observation: {
      accountId: 'alpha', scope: { kind: 'pool' }, source: 'anthropic:rejection',
      observedAt: probeTime + 1, status: 'rate_limited',
    },
    now: probeTime + 1,
  });

  await confirmRecovery({ pool: poolKey, reservationId: probe.id, now: probeTime + 2 });
  await releaseReservation({ pool: poolKey, reservationId: probe.id, now: probeTime + 2 });
  const nextRequest = await reserveAccount({
    pool: poolKey, accounts, balancing: false, now: probeTime + 2,
  });

  expect(nextRequest).toMatchObject({ kind: 'exhausted', reason: 'capacity_unavailable' });
});

it('lets one real request retry a billing-blocked account after the cooldown and serves later requests once it succeeds', async () => {
  saveSingleAccount();
  let now = 1_800_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  let calls = 0;
  const upstream = await startNativeUpstream((_call, response) => {
    calls += 1;
    if (calls > 1) return messageResponse(response);
    response.writeHead(402, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ type: 'error', error: { type: 'billing_error', message: 'payment required' } }));
  });
  const proxy = await startProxyCatalog([route(`http://127.0.0.1:${upstream.port}`)], 'anthropic-api__claude-native-fixture');

  try {
    await postMessages(proxy.port, proxy.token);
    now += RECOVERY_COOLDOWN_MS - 1;
    const inCooldown = await postMessages(proxy.port, proxy.token);
    const upstreamCallsInCooldown = calls;
    now += 1;
    const retry = await postMessages(proxy.port, proxy.token);
    const followup = await postMessages(proxy.port, proxy.token);

    expect(inCooldown.status).not.toBe(200);
    expect(upstreamCallsInCooldown).toBe(1);
    expect(retry.status).toBe(200);
    expect(followup.status).toBe(200);
    expect(calls).toBe(3);
  } finally {
    await proxy.close();
    await upstream.close();
  }
});

it('clears a billing block at once when the account credential changes', async () => {
  const poolKey = pool();
  const account = { id: 'alpha', enabled: true, generation: 'credential-before-renewal' };
  const initial = reservation(await reserveAccount({ pool: poolKey, accounts: [account], balancing: false, now: 99 }));
  await releaseReservation({ pool: poolKey, reservationId: initial.id, now: 99 });
  await recordObservation({
    pool: poolKey,
    observation: {
      accountId: 'alpha', scope: { kind: 'account' }, source: 'anthropic:billing',
      observedAt: 100, status: 'exhausted',
    },
    now: 100, generation: account.generation,
  });

  const afterCredentialChange = await reserveAccount({
    pool: poolKey, accounts: [{ ...account, generation: 'credential-after-renewal' }], balancing: false, now: 101,
  });

  expect(afterCredentialChange).toMatchObject({ kind: 'reserved', reservation: { accountId: 'alpha' } });
  expect(afterCredentialChange).not.toMatchObject({ probe: true });
});

it('leaves independently dimensioned capacity blocked after generic recovery', async () => {
  const poolKey = pool();
  const probeTime = 101 + RECOVERY_COOLDOWN_MS;
  const accounts = [{ id: 'alpha', enabled: true }];
  await recordObservation({
    pool: poolKey,
    observation: {
      accountId: 'alpha', scope: { kind: 'pool' }, source: 'anthropic:rejection',
      observedAt: 100, status: 'rate_limited',
    },
    now: 100,
  });
  const probe = reservation(await reserveAccount({
    pool: poolKey, accounts, balancing: false, now: probeTime,
  }));
  await recordObservation({
    pool: poolKey,
    observation: {
      accountId: 'alpha', scope: { kind: 'pool' }, source: 'anthropic:capacity',
      dimension: 'requests', observedAt: probeTime, status: 'rate_limited',
    },
    now: probeTime,
  });

  await confirmRecovery({ pool: poolKey, reservationId: probe.id, now: probeTime + 1 });
  await releaseReservation({ pool: poolKey, reservationId: probe.id, now: probeTime + 1 });
  const nextRequest = await reserveAccount({
    pool: poolKey, accounts, balancing: false, now: probeTime + 1,
  });

  expect(nextRequest).toMatchObject({ kind: 'exhausted', reason: 'capacity_unavailable' });
});

it('does not let an older nonprobe success clear a later rejection', async () => {
  const poolKey = pool();
  const accounts = [{ id: 'alpha', enabled: true }];
  const earlier = reservation(await reserveAccount({ pool: poolKey, accounts, balancing: false, now: 100 }));
  await recordObservation({
    pool: poolKey,
    observation: {
      accountId: 'alpha', scope: { kind: 'pool' }, source: 'anthropic:rejection',
      observedAt: 101, status: 'rate_limited',
    },
    now: 101,
  });

  await confirmRecovery({ pool: poolKey, reservationId: earlier.id, now: 102 });
  await releaseReservation({ pool: poolKey, reservationId: earlier.id, now: 102 });
  const probeTime = 101 + RECOVERY_COOLDOWN_MS;
  const probe = reservation(await reserveAccount({ pool: poolKey, accounts, balancing: false, now: probeTime }));
  await releaseReservation({ pool: poolKey, reservationId: probe.id, now: probeTime });
  const nextRequest = await reserveAccount({ pool: poolKey, accounts, balancing: false, now: probeTime });

  expect(nextRequest).toMatchObject({ kind: 'exhausted', reason: 'capacity_unavailable' });
});

it('preserves remaining-capacity ranking after generic recovery', async () => {
  const poolKey = pool();
  const accounts = [{ id: 'alpha', enabled: true }, { id: 'beta', enabled: true }];
  await recordObservation({
    pool: poolKey,
    observation: {
      accountId: 'alpha', scope: { kind: 'pool' }, source: 'anthropic:capacity',
      dimension: 'requests', observedAt: 100, status: 'healthy',
      remaining: { value: 3, unit: 'requests' },
    },
    now: 100,
  });
  await recordObservation({
    pool: poolKey,
    observation: {
      accountId: 'beta', scope: { kind: 'pool' }, source: 'anthropic:capacity',
      dimension: 'requests', observedAt: 100, status: 'healthy',
      remaining: { value: 9, unit: 'requests' },
    },
    now: 100,
  });
  await recordObservation({
    pool: poolKey,
    observation: {
      accountId: 'alpha', scope: { kind: 'pool' }, source: 'anthropic:rejection',
      observedAt: 101, status: 'rate_limited',
    },
    now: 101,
  });
  const probeTime = 101 + RECOVERY_COOLDOWN_MS;
  const probe = reservation(await reserveAccount({
    pool: poolKey, accounts, balancing: false, pinnedAccountId: 'alpha', now: probeTime,
  }));

  await confirmRecovery({ pool: poolKey, reservationId: probe.id, now: probeTime + 1 });
  await releaseReservation({ pool: poolKey, reservationId: probe.id, now: probeTime + 1 });
  const nextRequest = await reserveAccount({ pool: poolKey, accounts, balancing: true, now: probeTime + 2 });

  expect(reservation(nextRequest).accountId).toBe('beta');
});

const LATE_PROBE_AT = 100 + RECOVERY_COOLDOWN_MS;
const LATE_PROBE_DONE = LATE_PROBE_AT + RESERVATION_TTL_MS + 1;
const CURRENT_CREDENTIAL = 'credential-current';

function poolStatePath(): string {
  return join(home, 'account-pool-state.json');
}

function reserveCredentialed(now: number): Promise<ReserveResult> {
  return reserveAccount({
    pool: pool(), accounts: [{ id: 'alpha', enabled: true, generation: CURRENT_CREDENTIAL }],
    balancing: false, now, statePath: poolStatePath(),
  });
}

function rateLimit(observedAt: number): Promise<void> {
  return recordObservation({
    pool: pool(), now: observedAt, statePath: poolStatePath(), generation: CURRENT_CREDENTIAL,
    observation: { accountId: 'alpha', scope: { kind: 'pool' }, source: 'anthropic:rejection', observedAt, status: 'rate_limited' },
  });
}

async function startProbe(): Promise<Extract<ReserveResult, { kind: 'reserved' }>> {
  const warm = reservation(await reserveCredentialed(99));
  await releaseReservation({ pool: pool(), reservationId: warm.id, now: 99, statePath: poolStatePath() });
  await rateLimit(100);
  const probe = await reserveCredentialed(LATE_PROBE_AT);
  if (probe.kind !== 'reserved') throw new Error('Expected a probe reservation');
  return probe;
}

async function finishProbeAfterExpiry(probe: Extract<ReserveResult, { kind: 'reserved' }>, generation: string): Promise<void> {
  const reservationId = probe.reservation.id;
  await confirmRecovery({
    pool: pool(), reservationId, generation, now: LATE_PROBE_DONE, statePath: poolStatePath(),
    expiredProbe: { accountId: probe.reservation.accountId, recoveryProbes: probe.recoveryProbes ?? {} },
  });
  await releaseReservation({ pool: pool(), reservationId, now: LATE_PROBE_DONE, statePath: poolStatePath() });
}

// Principle: Observable behavior is an operation or a state that helps a client reach one of its goals.
it('serves the next request without a probe once a probe that outlived its reservation succeeds', async () => {
  await finishProbeAfterExpiry(await startProbe(), CURRENT_CREDENTIAL);

  const nextRequest = await reserveCredentialed(LATE_PROBE_DONE + 1);

  expect(nextRequest).toMatchObject({ kind: 'reserved', reservation: { accountId: 'alpha' } });
  expect(nextRequest).not.toMatchObject({ probe: true });
});

// Principle: Observable behavior is an operation or a state that helps a client reach one of its goals.
it('lets a parallel request through once a probe that outlived its reservation succeeds', async () => {
  await finishProbeAfterExpiry(await startProbe(), CURRENT_CREDENTIAL);
  reservation(await reserveCredentialed(LATE_PROBE_DONE + 1));

  const parallelRequest = await reserveCredentialed(LATE_PROBE_DONE + 2);

  expect(parallelRequest).toMatchObject({ kind: 'reserved', reservation: { accountId: 'alpha' } });
});

// Principle: The test fails when a real bug enters the code it exercises.
it('keeps a rejection recorded after a late probe started when that probe succeeds', async () => {
  const probe = await startProbe();
  await rateLimit(LATE_PROBE_AT + 1);
  await finishProbeAfterExpiry(probe, CURRENT_CREDENTIAL);

  const nextRequest = await reserveCredentialed(LATE_PROBE_DONE + 1);

  expect(nextRequest).toMatchObject({ kind: 'reserved', probe: true });
});

// Principle: The test fails when a real bug enters the code it exercises.
it('keeps the block when a late probe succeeds under a credential the pool no longer holds', async () => {
  await finishProbeAfterExpiry(await startProbe(), 'credential-replaced');

  const nextRequest = await reserveCredentialed(LATE_PROBE_DONE + 1);

  expect(nextRequest).toMatchObject({ kind: 'reserved', probe: true });
});

// Principle: Act, then check the state of the system under test or its collaborators through the public API.
it('clears the block when a proxied probe outlasts its reservation and succeeds', async () => {
  saveSingleAccount();
  let now = 1_800_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  let calls = 0;
  const upstream = await startNativeUpstream((_call, response) => {
    calls += 1;
    if (calls === 1) return quotaResponse(response, null);
    now += RESERVATION_TTL_MS + 1;
    messageResponse(response);
  });
  const proxy = await startProxyCatalog([route(`http://127.0.0.1:${upstream.port}`)], 'anthropic-api__claude-native-fixture');

  try {
    await postMessages(proxy.port, proxy.token);
    now += RECOVERY_COOLDOWN_MS;
    const probe = await postMessages(proxy.port, proxy.token);
    const nextRequest = await reserveAccount({
      pool: { providerId: 'anthropic-api', modelId: 'claude-native-fixture', billingType: 'api' },
      accounts: [{ id: 'alpha', enabled: true }], balancing: false, now, statePath: poolStatePath(),
    });

    expect(probe.status).toBe(200);
    expect(nextRequest).toMatchObject({ kind: 'reserved', reservation: { accountId: 'alpha' } });
    expect(nextRequest).not.toMatchObject({ probe: true });
  } finally {
    await proxy.close();
    await upstream.close();
  }
});
