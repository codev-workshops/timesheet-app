const messages = {
  unavailable: 'Duration suggestion is unavailable.',
  rate_limited: 'Too many prediction requests.',
  invalid_request: 'The prediction request is invalid.',
  not_found: 'The prediction client was not found.',
  unauthorized: 'Sign in to request a duration suggestion.',
  aborted: 'The prediction request was cancelled.',
};

export type PredictionErrorKind = keyof typeof messages;

export class PredictionError extends Error {
  readonly kind: PredictionErrorKind;
  readonly retryAfterSeconds?: number;

  constructor(kind: PredictionErrorKind, retryAfterSeconds?: number) {
    super(messages[kind]);
    this.name = 'PredictionError';
    this.kind = kind;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
