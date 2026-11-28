import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { GitHubClient } from './github-api.mjs';
import {
  ISSUE_INSTRUCTIONS_BODY,
  ISSUE_INSTRUCTIONS_MARKER,
  classifyText,
  mergeLabelsSafely,
} from './utils.mjs';

/**
 * Handles `issues.opened` event:
 * - Posts welcome instructions once (idempotent).
 * - Automatically classifies the issue without guessing difficulty levels.
 * @param {GitHubClient} client
 * @param {object} event
 */
export async function handleIssueOpened(client, event) {
  const issue = event?.issue;
  if (!issue || issue.pull_request) {
    return { skipped: true, reason: 'not-an-issue' };
  }

  const issueNumber = issue.number;
  const comments = await client.listIssueComments(issueNumber);
  const alreadyPosted = comments.some(
    (c) => typeof c.body === 'string' && c.body.includes(ISSUE_INSTRUCTIONS_MARKER)
  );

  let commented = false;
  if (!alreadyPosted) {
    await client.createComment(issueNumber, ISSUE_INSTRUCTIONS_BODY);
    commented = true;
  }

  const existingLabels = (issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
  const autoLabels = classifyText(issue.title, issue.body);
  const mergedLabels = mergeLabelsSafely(existingLabels, [], autoLabels);

  const addedLabels = mergedLabels.filter((l) => !existingLabels.includes(l));
  if (addedLabels.length > 0) {
    await client.addLabels(issueNumber, addedLabels);
  }

  return { commented, addedLabels };
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const repoFull = process.env.GITHUB_REPOSITORY || '';
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const [owner, repo] = repoFull.split('/');

  if (!token || !owner || !repo || !eventPath) {
    throw new Error('Missing required GitHub Actions environment variables.');
  }

  const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
  const client = new GitHubClient({ token, owner, repo });
  const result = await handleIssueOpened(client, event);
  console.log('[wocs-issue-instructions]', JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('[wocs-issue-instructions] Error:', err);
    process.exit(1);
  });
}
