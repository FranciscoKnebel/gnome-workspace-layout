import { isRecord, isStringArray } from './objects.js';

export type OperationResult = {
  ok: boolean;
  errors: string[];
  messages: string[];
};

export function result(errors: string[], messages: string[]): OperationResult {
  return { ok: errors.length === 0, errors, messages };
}

export function operationFailure(
  error: unknown,
  describe: (value: unknown) => string = String,
): OperationResult {
  return result([describe(error)], []);
}

export function isOperationResult(
  value: unknown,
): value is Record<string, unknown> & OperationResult {
  return (
    isRecord(value) &&
    isStringArray(value.errors) &&
    isStringArray(value.messages) &&
    value.ok === (value.errors.length === 0)
  );
}
