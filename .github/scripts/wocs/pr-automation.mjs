import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { GitHubApiError, GitHubClient } from './github-api.mjs';
import {
  MAINTAINER_REVIEWER,
  classifyText,
  extractLinkedIssueNumbers,
  mergeLabelsSafely,
} from './utils.mjs';

const MISSING_ISSUE_MARKER = '<!-- wocs-missing-linked-issue -->';
const CONFLICT_ASSIGNEE_MARKER = '<!-- wocs-conflicting-assignees -->';

/**
 * Handles `pull_request_target` events (`opened`, `edited`, `synchronize`, `reopened`, `ready_for_review`).
 * Never executes untrusted fork code; operates strictly via GitHub REST API.
 * @param {GitHubClient} client
 * @param {object} event
 */
export async function handlePullRequest(client, event) {
  const pr = event?.pull_request;
  if (!pr) {
    return { skipped: true, reason: 'no-pull-request' };
  }

  const prNumber = pr.number;
  const action = event.action || 'opened';
  const existingPrLabels = (pr.labels || []).map((l) => (typeof l === 'string' ? l : l.name));

  // 1. Detect linked issues from PR body
  const linkedIssueNumbers = extractLinkedIssueNumbers(pr.body || '');
  const inheritedLabels = ['wocs'];
  const issueAssignees = new Set();

  for (const issueNum of linkedIssueNumbers) {
    try {
      const issue = await client.getIssue(issueNum);
      if (issue && !issue.pull_request) {
        const labels = (issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name));
        inheritedLabels.push(...labels);
        for (const assignee of issue.assignees || []) {
          if (assignee?.login) {
            issueAssignees.add(assignee.login);
          }
        }
      }
    } catch (err) {
      if (!(err instanceof GitHubApiError && err.status === 404)) {
        throw err;
      }
    }
  }

  // 2. Merge labels: always include 'wocs', preserve existing PR labels, inherit issue labels,
  //    and auto-classify without conflicting with inherited labels or inventing difficulty levels.
  const autoLabels = classifyText(pr.title, pr.body);
  const finalLabels = mergeLabelsSafely(existingPrLabels, inheritedLabels, autoLabels);
  const labelsToAdd = finalLabels.filter((l) => !existingPrLabels.includes(l));

  if (labelsToAdd.length > 0) {
    await client.addLabels(prNumber, labelsToAdd);
  }

  // 3. Warn if no linked issue is found (idempotent)
  let missingIssueWarned = false;
  if (linkedIssueNumbers.length === 0) {
    const comments = await client.listIssueComments(prNumber);
    const alreadyWarned = comments.some(
      (c) => typeof c.body === 'string' && c.body.includes(MISSING_ISSUE_MARKER)
    );
    if (!alreadyWarned) {
      await client.createComment(
        prNumber,
        `${MISSING_ISSUE_MARKER}\n⚠️ **No linked issue detected.**\n\nPlease link the issue this PR resolves using \`Closes #issue_number\` (or \`Fixes #issue_number\` / \`Resolves #issue_number\`) in the PR description so WOCS labels and assignees can be synchronized automatically.`
      );
      missingIssueWarned = true;
    }
  }

  // 4. Sync PR assignees from linked issue(s)
  let assigneeSyncStatus = 'none';
  const existingPrAssignees = (pr.assignees || []).map((a) => a.login);

  if (issueAssignees.size === 1) {
    const [targetAssignee] = Array.from(issueAssignees);
    if (!existingPrAssignees.includes(targetAssignee)) {
      await client.addAssignees(prNumber, [targetAssignee]);
      assigneeSyncStatus = `assigned:${targetAssignee}`;
    } else {
      assigneeSyncStatus = 'already-assigned';
    }
  } else if (issueAssignees.size > 1) {
    assigneeSyncStatus = 'conflict';
    const comments = await client.listIssueComments(prNumber);
    const alreadyNotified = comments.some(
      (c) => typeof c.body === 'string' && c.body.includes(CONFLICT_ASSIGNEE_MARKER)
    );
    if (!alreadyNotified) {
      const list = Array.from(issueAssignees)
        .map((u) => `@${u}`)
        .join(', ');
      await client.createComment(
        prNumber,
        `${CONFLICT_ASSIGNEE_MARKER}\n⚠️ @${MAINTAINER_REVIEWER} Multiple linked issues have conflicting assignees (${list}). Skipping automatic PR assignment—please assign manually.`
      );
    }
  }

  // 5. Request review from shashankkshyp on newly opened PRs
  let reviewerStatus = 'skipped';
  const isAuthorMaintainer = pr.user?.login?.toLowerCase() === MAINTAINER_REVIEWER.toLowerCase();
  const alreadyRequested = (pr.requested_reviewers || []).some(
    (r) => r.login?.toLowerCase() === MAINTAINER_REVIEWER.toLowerCase()
  );

  if ((action === 'opened' || action === 'reopened' || action === 'ready_for_review') && !isAuthorMaintainer && !alreadyRequested) {
    try {
      await client.requestReviewers(prNumber, [MAINTAINER_REVIEWER]);
      reviewerStatus = 'requested';
    } catch (err) {
      if (err instanceof GitHubApiError && (err.status === 403 || err.status === 422)) {
        console.warn(`[wocs-pr-automation] Could not request reviewer ${MAINTAINER_REVIEWER}: ${err.message}`);
        reviewerStatus = `error:${err.status}`;
      } else {
        throw err;
      }
    }
  }

  return {
    prNumber,
    linkedIssueNumbers,
    labelsAdded: labelsToAdd,
    missingIssueWarned,
    assigneeSyncStatus,
    reviewerStatus,
  };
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
  const result = await handlePullRequest(client, event);
  console.log('[wocs-pr-automation]', JSON.stringify(result));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error('[wocs-pr-automation] Error:', err);
    process.exit(1);
  });
}
