import { plainTextLine } from '../shared/display.js';
import type { OperationResult } from '../shared/result.js';

// Messages and errors can both contain externally supplied window titles.
export function printResult(result: OperationResult): void {
  for (const message of result.messages) {
    console.log(plainTextLine(message));
  }

  for (const error of result.errors) {
    console.error(plainTextLine(error));
  }

  if (!result.ok) {
    process.exitCode = 1;
  }
}
