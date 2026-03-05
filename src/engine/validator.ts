import { FASTEXPR_OPERATORS, DATA_FIELDS } from "../brain/constants.ts";
import { logger } from "../logger.ts";

// Build sets for quick lookup
const VALID_OPERATORS = new Set<string>(FASTEXPR_OPERATORS);
const VALID_FIELDS = new Set<string>([
  ...DATA_FIELDS.price,
  ...DATA_FIELDS.fundamental,
  ...DATA_FIELDS.analyst,
  ...DATA_FIELDS.technical,
]);

// Banned patterns that indicate LLM hallucination
const BANNED_PATTERNS = [
  /^\s*$/, // empty
  /```/, // code fence
  /^#/, // markdown header
  /def\s+/, // python function
  /function\s+/, // javascript function
  /import\s+/, // import statement
  /return\s+/, // return statement
  /for\s*\(/, // for loop
  /^\s*\/\//, // comment
];

export interface ValidationResult {
  valid: boolean;
  expression: string;
  errors: string[];
}

/**
 * Validate a FASTEXPR expression before submitting to WQ BRAIN.
 * Checks:
 * 1. Not empty / not too long
 * 2. Balanced parentheses
 * 3. No banned patterns (LLM hallucination)
 * 4. All function calls are known operators
 * 5. All identifiers are known data fields or numeric literals
 */
export function validateExpression(raw: string): ValidationResult {
  const errors: string[] = [];

  // Clean: trim whitespace, remove wrapping quotes
  let expr = raw.trim();
  if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith("'") && expr.endsWith("'"))) {
    expr = expr.slice(1, -1).trim();
  }

  // Take only the first line (LLM sometimes outputs explanation after)
  const firstLine = expr.split("\n")[0]!.trim();
  if (firstLine !== expr) {
    logger.debug("Validator: trimmed multi-line response to first line");
    expr = firstLine;
  }

  if (!expr) {
    errors.push("Expression is empty");
    return { valid: false, expression: expr, errors };
  }

  if (expr.length > 2000) {
    errors.push(`Expression too long: ${expr.length} chars (max 2000)`);
    return { valid: false, expression: expr, errors };
  }

  // Banned patterns
  for (const pattern of BANNED_PATTERNS) {
    if (pattern.test(expr)) {
      errors.push(`Expression matches banned pattern: ${pattern}`);
    }
  }

  // Balanced parentheses
  let depth = 0;
  for (const ch of expr) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth < 0) {
      errors.push("Unbalanced parentheses: unexpected )");
      break;
    }
  }
  if (depth > 0) {
    errors.push(`Unbalanced parentheses: ${depth} unclosed (`);
  }

  // Extract function calls: word followed by (
  const funcCalls = expr.match(/([a-z_][a-z0-9_]*)\s*\(/gi);
  if (funcCalls) {
    for (const call of funcCalls) {
      const funcName = call.replace(/\s*\($/, "");
      if (!VALID_OPERATORS.has(funcName)) {
        errors.push(`Unknown operator: ${funcName}`);
      }
    }
  }

  // Extract identifiers (not function calls, not numbers)
  // Match word boundaries that are NOT followed by ( and NOT purely numeric
  const identifiers = expr.match(/\b([a-z_][a-z0-9_]*)\b(?!\s*\()/gi);
  if (identifiers) {
    for (const ident of identifiers) {
      // Skip numeric-looking identifiers and common grouping keywords
      if (/^\d/.test(ident)) continue;
      if (!VALID_FIELDS.has(ident) && !VALID_OPERATORS.has(ident)) {
        errors.push(`Unknown data field: ${ident}`);
      }
    }
  }

  if (errors.length > 0) {
    logger.debug(`Validator: ${errors.length} error(s) — ${errors.join("; ")}`);
  }

  return { valid: errors.length === 0, expression: expr, errors };
}
