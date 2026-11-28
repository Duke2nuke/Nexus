import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { GitHubApiError, GitHubClient } from './github-api.mjs';
import { extractLinkedIssueNumbers, mergeLabelsSafely } from './utils.mjs';

/**
 * Handles `issues.labeled` and `issues.unlabeled` events.
 * Synchronizes the issue's labels (including difficulty levels) to all open PRs
 * that reference this issue via Closes/Fixes/Resolves #issueNumber.
 * Never removes the mandatory `wocs` label and preserves unrelated PR labels.
 * @param {GitHubClient} client
 * @param {object} event
 */
export async function handleIssueLabelSync(client, event) {
  const issue = event?.issue;
  if (!issue || issue.pull_request) {
    return { skipped: true, reason: 'not-an-issue' };
  }

  const issueNumber = issue.number;
  const action = event.action || 'labeled';
  const removedLabel = action === 'unlabeled' ? event.label?.name : null;
  const issueLabels = (issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
  const openPrs = await client.listOpenPullRequests();

  const updatedPrs = [];
  for (const pr of openPrs) {
    const linked = extractLinkedIssueNumbers(pr.body || '');
    if (!linked.includes(issueNumber)) continue;

    const existingPrLabels = (pr.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
    const addedLabels = [];
    const removedLabels = [];

    if (removedLabel && removedLabel !== 'wocs' && existingPrLabels.includes(removedLabel)) {
      try {
        await client.removeLabel(pr.number, removedLabel);
        removedLabels.push(removedLabel);
      } catch (err) {
        if (!(err instanceof GitHubApiError && err.status === 404)) {
          throw err;
        }
      }
    }

    const merged = mergeLabelsSafely(existingPrLabels, ['wocs', ...issueLabels], []);
    const toAdd = merged.filter((l) => !existingPrLabels.includes(l));

    if (toAdd.length > 0) {
      await client.addLabels(pr.number, toAdd);
      addedLabels.push(...toAdd);
    }

    if (addedLabels.length > 0 || removedLabels.length > 0) {
      updatedPrs.push({ prNumber: pr.number, addedLabels, removedLabels });
    }
  }

  return { issueNumber, updatedPrs };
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
  const result = await handleIssueLabelSync(client, event);
  console.log('[wocs-label-sync]', JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('[wocs-label-sync] Error:', err);
    process.exit(1);
  });
}
