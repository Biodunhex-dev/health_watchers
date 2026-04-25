#!/usr/bin/env ts-node
/**
 * Deployment Verification Script
 *
 * Verifies that all services are correctly initialized after deployment.
 * Exits with code 1 if any check fails.
 *
 * Usage:
 *   ts-node scripts/verify-deployment.ts
 *
 * Environment variables:
 *   API_URL              - API base URL (default: http://localhost:3001)
 *   STELLAR_SERVICE_URL  - Stellar service URL (default: http://localhost:3002)
 *   STELLAR_NETWORK      - Expected network: testnet | mainnet (default: testnet)
 *   STELLAR_SERVICE_SECRET - Bearer token for protected stellar endpoints
 */

import https from 'https';
import http from 'http';

const API_URL = process.env.API_URL ?? 'http://localhost:3001';
const STELLAR_URL = process.env.STELLAR_SERVICE_URL ?? 'http://localhost:3002';
const EXPECTED_NETWORK = process.env.STELLAR_NETWORK ?? 'testnet';
const STELLAR_SECRET = process.env.STELLAR_SERVICE_SECRET ?? '';

let passed = 0;
let failed = 0;

function log(icon: string, label: string, detail?: string): void {
  const msg = detail ? `${icon} ${label}: ${detail}` : `${icon} ${label}`;
  console.log(msg);
}

function pass(label: string, detail?: string): void {
  log('✅', label, detail);
  passed++;
}

function fail(label: string, detail?: string): void {
  log('❌', label, detail);
  failed++;
}

async function get(url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https') ? https : http;
    const req = lib.get(url, { headers }, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode ?? 0, body: data });
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(10_000, () => { req.destroy(); reject(new Error('Request timeout')); });
  });
}

// ── Checks ────────────────────────────────────────────────────────────────────

async function checkApiLiveness(): Promise<void> {
  try {
    const { status, body } = await get(`${API_URL}/health/live`);
    if (status === 200 && body.status === 'alive') {
      pass('API liveness', `uptime=${body.uptime?.toFixed(1)}s`);
    } else {
      fail('API liveness', `status=${status} body=${JSON.stringify(body)}`);
    }
  } catch (err: any) {
    fail('API liveness', err.message);
  }
}

async function checkApiReadiness(): Promise<void> {
  try {
    const { status, body } = await get(`${API_URL}/health/ready`);
    if (status === 200 && body.status === 'ready') {
      pass('API readiness', `mongodb=${body.checks?.mongodb?.status}`);
    } else {
      fail('API readiness', `status=${status} mongodb=${body.checks?.mongodb?.status}`);
    }
  } catch (err: any) {
    fail('API readiness', err.message);
  }
}

async function checkApiVersionEndpoint(): Promise<void> {
  try {
    const { status, body } = await get(`${API_URL}/api/versions`);
    if (status === 200 && body.current === 'v1') {
      pass('API versions endpoint', `current=${body.current}`);
    } else {
      fail('API versions endpoint', `status=${status}`);
    }
  } catch (err: any) {
    fail('API versions endpoint', err.message);
  }
}

async function checkStellarHealth(): Promise<void> {
  try {
    const { status, body } = await get(`${STELLAR_URL}/health`);
    if (status === 200 && (body.status === 'ok' || body.status === 'degraded')) {
      pass('Stellar service health', `status=${body.status} network=${body.network}`);
    } else {
      fail('Stellar service health', `status=${status}`);
    }
  } catch (err: any) {
    fail('Stellar service health', err.message);
  }
}

async function checkStellarNetwork(): Promise<void> {
  try {
    const { status, body } = await get(`${STELLAR_URL}/network`);
    if (status === 200 && body.network === EXPECTED_NETWORK) {
      pass('Stellar network config', `network=${body.network}`);
    } else {
      fail('Stellar network config', `expected=${EXPECTED_NETWORK} got=${body.network}`);
    }
  } catch (err: any) {
    fail('Stellar network config', err.message);
  }
}

async function checkStellarPauseState(): Promise<void> {
  try {
    const { status, body } = await get(`${STELLAR_URL}/pause/status`);
    if (status === 200 && body.paused === false) {
      pass('Stellar pause state', 'not paused');
    } else if (status === 200 && body.paused === true) {
      fail('Stellar pause state', `service is paused! reason=${body.reason}`);
    } else {
      fail('Stellar pause state', `status=${status}`);
    }
  } catch (err: any) {
    fail('Stellar pause state', err.message);
  }
}

async function checkStellarFeeStats(): Promise<void> {
  try {
    const { status, body } = await get(`${STELLAR_URL}/fee-stats`);
    if (status === 200 && body.standard) {
      pass('Stellar fee stats', `standard=${body.standard.stroops} stroops`);
    } else {
      fail('Stellar fee stats', `status=${status}`);
    }
  } catch (err: any) {
    fail('Stellar fee stats', err.message);
  }
}

async function checkStellarBalance(): Promise<void> {
  if (!STELLAR_SECRET) {
    log('⏭️', 'Stellar balance check', 'skipped (STELLAR_SERVICE_SECRET not set)');
    return;
  }
  const platformKey = process.env.STELLAR_PLATFORM_PUBLIC_KEY;
  if (!platformKey) {
    log('⏭️', 'Stellar balance check', 'skipped (STELLAR_PLATFORM_PUBLIC_KEY not set)');
    return;
  }
  try {
    const { status, body } = await get(
      `${STELLAR_URL}/balance/${platformKey}`,
      { Authorization: `Bearer ${STELLAR_SECRET}` }
    );
    if (status === 200 && body.success) {
      pass('Stellar platform balance', `XLM=${body.balance}`);
    } else {
      fail('Stellar platform balance', `status=${status}`);
    }
  } catch (err: any) {
    fail('Stellar platform balance', err.message);
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  console.log(`\n🔍 Deployment Verification — ${new Date().toISOString()}`);
  console.log(`   API:     ${API_URL}`);
  console.log(`   Stellar: ${STELLAR_URL}`);
  console.log(`   Network: ${EXPECTED_NETWORK}\n`);

  await checkApiLiveness();
  await checkApiReadiness();
  await checkApiVersionEndpoint();
  await checkStellarHealth();
  await checkStellarNetwork();
  await checkStellarPauseState();
  await checkStellarFeeStats();
  await checkStellarBalance();

  console.log(`\n─────────────────────────────────────`);
  console.log(`Results: ${passed} passed, ${failed} failed`);

  if (failed > 0) {
    console.error(`\n❌ Deployment verification FAILED (${failed} check(s) failed)\n`);
    process.exit(1);
  }

  console.log(`\n✅ Deployment verification PASSED\n`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Unexpected error:', err);
  process.exit(1);
});
