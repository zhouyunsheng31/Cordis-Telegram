/*
 * TextField numeric typing helpers shared by the legacy DOM renderer and the
 * Intelligent UI Solid layer. `inputMode` is a keyboard hint only; numeric
 * typing requires a JSON-number bound value or an explicit field declaration.
 */

const DECIMAL_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

export function isDeclaredNumericField(spec: Record<string, any> | null | undefined): boolean {
  return spec?.valueType === 'number' || spec?.inputType === 'number';
}

/**
 * Store a finite JSON number for valid decimal input only when the field is
 * numeric by rule; empty input stays "" (never 0) and invalid text stays the
 * raw string so no user input is lost.
 */
export function coerceTextFieldValue(raw: string, numericIntent: boolean): string | number {
  if(!numericIntent) return raw;
  const trimmed = String(raw ?? '').trim();
  if(!trimmed || !DECIMAL_NUMBER_RE.test(trimmed)) return raw;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : raw;
}
