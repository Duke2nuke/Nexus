/**
 * Shared utilities for WOCS GitHub automation.
 * Pure functions with no external dependencies for easy unit testing.
 */

export const DIFFICULTY_LABELS = ['lvl1', 'lvl2', 'lvl3'];
export const MAINTAINER_REVIEWER = 'shashankkshyp';
export const MAX_OPEN_CLAIMED_ISSUES = 5;

export const ISSUE_INSTRUCTIONS_MARKER = 'To claim this issue, simply comment `/claim`.';
export const ISSUE_INSTRUCTIONS_BODY = `👋 Thanks for contributing to Nexus!

To claim this issue, simply comment \`/claim\`.

📌 WOCS Contribution Rules:
- You can claim a maximum of 5 open issues at a time.
- If you have already claimed 5 issues, complete or release one before claiming another.
- Please claim an issue before starting work.
- Create a PR and link this issue using \`Closes #issue_number\`.

Happy contributing! 💙`;

/**
 * Validates a GitHub username against GitHub's username rules.
 * @param {string} username
 * @returns {boolean}
 */
export function isValidGitHubUsername(username) {
  if (typeof username !== 'string' || username.length === 0 || username.length > 39) {
    return false;
  }
  return /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/.test(username);
}

/**
 * Extracts linked issue numbers from PR body/title using Closes/Fixes/Resolves #123.
 * @param {string} text
 * @returns {number[]} Deduplicated list of positive issue numbers
 */
export function extractLinkedIssueNumbers(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return [];
  }
  const regex = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/gi;
  const numbers = new Set();
  let match;
  while ((match = regex.exec(text)) !== null) {
    const num = Number.parseInt(match[1], 10);
    if (Number.isSafeInteger(num) && num > 0) {
      numbers.add(num);
    }
  }
  return Array.from(numbers);
}

/**
 * Parses a slash command from an issue comment body.
 * @param {string} body
 * @returns {'claim' | 'unclaim' | null}
 */
export function parseSlashCommand(body) {
  if (typeof body !== 'string') return null;
  const firstLine = body.trim().split(/\r?\n/)[0].trim().toLowerCase();
  if (firstLine === '/claim') return 'claim';
  if (firstLine === '/unclaim') return 'unclaim';
  return null;
}

const CLASSIFICATION_RULES = [
  { label: 'bug', keywords: ['bug', 'error', 'crash', 'broken', 'fix', 'exception', 'fail'] },
  { label: 'enhancement', keywords: ['feature', 'enhancement', 'improve', 'support', 'add '] },
  { label: 'documentation', keywords: ['docs', 'documentation', 'readme', 'typo', 'guide'] },
  { label: 'frontend', keywords: ['frontend', 'ui', 'css', 'react', 'next.js', 'component', 'tailwind'] },
  { label: 'backend', keywords: ['backend', 'api', 'server', 'database', 'convex', 'auth', 'webhook'] },
  { label: 'testing', keywords: ['test', 'vitest', 'unit test', 'e2e', 'coverage'] },
];

/**
 * Automatically classifies an issue or PR based on title and body.
 * Never guesses or returns difficulty labels (lvl1, lvl2, lvl3).
 * @param {string} title
 * @param {string} body
 * @returns {string[]}
 */
export function classifyText(title = '', body = '') {
  const haystack = `${title}\n${body}`.toLowerCase();
  const matched = [];
  for (const rule of CLASSIFICATION_RULES) {
    if (rule.keywords.some((kw) => haystack.includes(kw))) {
      matched.push(rule.label);
    }
  }
  return matched;
}

/**
 * Merges existing labels with new labels, preserving all existing labels
 * and ensuring no duplicate or difficulty-overwriting behavior.
 * @param {string[]} existingLabels
 * @param {string[]} inheritedLabels
 * @param {string[]} autoClassifiedLabels
 * @returns {string[]}
 */
export function mergeLabelsSafely(existingLabels = [], inheritedLabels = [], autoClassifiedLabels = []) {
  const result = new Set(existingLabels);
  for (const label of inheritedLabels) {
    result.add(label);
  }
  const hasDifficulty = Array.from(result).some((l) => DIFFICULTY_LABELS.includes(l));
  for (const label of autoClassifiedLabels) {
    if (DIFFICULTY_LABELS.includes(label)) continue;
    // Do not add conflicting type labels if inherited labels already specify one
    if (label === 'bug' && result.has('enhancement')) continue;
    if (label === 'enhancement' && result.has('bug')) continue;
    result.add(label);
  }
  // Ensure difficulty labels are never invented
  if (!hasDifficulty) {
    for (const diff of DIFFICULTY_LABELS) {
      if (!inheritedLabels.includes(diff) && !existingLabels.includes(diff)) {
        result.delete(diff);
      }
    }
  }
  return Array.from(result);
}
