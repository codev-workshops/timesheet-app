import type { QueryClient } from '@tanstack/react-query';
import type { PredictionError } from '../api/predictionError';

let state = {
  unauthorizedError: null as PredictionError | null,
  cooldownUntil: 0,
};
let cooldownTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function publish(next: typeof state) {
  state = next;
  listeners.forEach(listener => listener());
}

export const getPredictionQueryState = () => state;

export function subscribeToPredictionQueryState(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function clearPredictionQueries(queryClient: QueryClient) {
  queryClient.removeQueries({ queryKey: ['predictions'] });
  clearTimeout(cooldownTimer);
  if (state.cooldownUntil) publish({ ...state, cooldownUntil: 0 });
}

export function blockUnauthorizedPredictions(queryClient: QueryClient, error: PredictionError) {
  if (state.unauthorizedError) return;
  publish({ ...state, unauthorizedError: error });
  clearPredictionQueries(queryClient);
}

export function resumePredictionsAfterLogin() {
  if (state.unauthorizedError) publish({ ...state, unauthorizedError: null });
}

export function startPredictionCooldown(retryAfterSeconds: number | undefined) {
  const cooldownUntil = Date.now() + (retryAfterSeconds ?? 30) * 1000;
  if (cooldownUntil <= state.cooldownUntil) return;

  function endCooldown() {
    const remaining = cooldownUntil - Date.now();
    if (remaining > 0) {
      cooldownTimer = setTimeout(endCooldown, Math.min(remaining, 2_147_483_647));
    } else {
      publish({ ...state, cooldownUntil: 0 });
    }
  }

  clearTimeout(cooldownTimer);
  publish({ ...state, cooldownUntil });
  endCooldown();
}
