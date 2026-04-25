/**
 * Emergency Pause Mechanism for stellar-service
 *
 * - Admin (via STELLAR_SERVICE_SECRET) can pause all state-changing operations
 * - Paused state is stored in-process (survives restarts via EMERGENCY_PAUSED env var)
 * - Auto-unpause after AUTO_UNPAUSE_MS (default 72 hours) to prevent indefinite lockup
 * - Emits structured log events on pause/unpause
 * - Read-only endpoints and repayment are exempt from the pause guard
 */

import logger from './logger.js';

const AUTO_UNPAUSE_MS = parseInt(process.env.EMERGENCY_PAUSE_DURATION_MS ?? '', 10)
  || 72 * 60 * 60 * 1000; // 72 hours

interface PauseState {
  paused: boolean;
  pausedAt: Date | null;
  pausedBy: string | null;
  reason: string | null;
  autoUnpauseAt: Date | null;
}

const state: PauseState = {
  paused: process.env.EMERGENCY_PAUSED === 'true',
  pausedAt: process.env.EMERGENCY_PAUSED === 'true' ? new Date() : null,
  pausedBy: null,
  reason: null,
  autoUnpauseAt: process.env.EMERGENCY_PAUSED === 'true'
    ? new Date(Date.now() + AUTO_UNPAUSE_MS)
    : null,
};

let autoUnpauseTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleAutoUnpause(): void {
  if (autoUnpauseTimer) clearTimeout(autoUnpauseTimer);
  autoUnpauseTimer = setTimeout(() => {
    if (state.paused) {
      state.paused = false;
      logger.warn({ event: 'Unpaused', trigger: 'auto', autoUnpauseAt: state.autoUnpauseAt }, 'Emergency pause auto-expired');
      state.pausedAt = null;
      state.pausedBy = null;
      state.reason = null;
      state.autoUnpauseAt = null;
    }
  }, AUTO_UNPAUSE_MS);
}

// If started in paused state, schedule auto-unpause
if (state.paused) scheduleAutoUnpause();

export function pause(by: string, reason?: string): PauseState {
  state.paused = true;
  state.pausedAt = new Date();
  state.pausedBy = by;
  state.reason = reason ?? null;
  state.autoUnpauseAt = new Date(Date.now() + AUTO_UNPAUSE_MS);
  scheduleAutoUnpause();
  logger.warn({ event: 'Paused', by, reason, autoUnpauseAt: state.autoUnpauseAt }, 'Emergency pause activated');
  return { ...state };
}

export function unpause(by: string): PauseState {
  if (autoUnpauseTimer) { clearTimeout(autoUnpauseTimer); autoUnpauseTimer = null; }
  state.paused = false;
  state.pausedAt = null;
  state.pausedBy = null;
  state.reason = null;
  state.autoUnpauseAt = null;
  logger.warn({ event: 'Unpaused', by }, 'Emergency pause lifted manually');
  return { ...state };
}

export function getPauseState(): PauseState {
  // Check if auto-unpause time has passed (belt-and-suspenders)
  if (state.paused && state.autoUnpauseAt && new Date() >= state.autoUnpauseAt) {
    unpause('auto-expiry');
  }
  return { ...state };
}

export function isPaused(): boolean {
  return getPauseState().paused;
}
