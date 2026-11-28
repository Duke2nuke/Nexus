import { describe, it, expect, vi } from 'vitest';
import { GitHubApiError, GitHubClient } from '../../.github/scripts/wocs/github-api.mjs';
import { handleIssueOpened } from '../../.github/scripts/wocs/issue-instructions.mjs';
import { handleIssueComment } from '../../.github/scripts/wocs/issue-claim.mjs';
import { handlePullRequest } from '../../.github/scripts/wocs/pr-automation.mjs';
import { handleIssueLabelSync } from '../../.github/scripts/wocs/label-sync.mjs';
import {
  ISSUE_INSTRUCTIONS_BODY,
  extractLinkedIssueNumbers,
  isValidGitHubUsername,
  mergeLabelsSafely,
  parseSlashCommand,
} from '../../.github/scripts/wocs/utils.mjs';

function createMockClient(overrides = {}) {
  return {
    acquireRepoLock: vi.fn().mockResolvedValue('refs/wocs/claim-lock'),
    releaseRepoLock: vi.fn().mockResolvedValue(undefined),
    getIssue: vi.fn(),
    listOpenAssignedIssues: vi.fn().mockResolvedValue([]),
    addAssignees: vi.fn().mockResolvedValue({}),
    removeAssignees: vi.fn().mockResolvedValue({}),
    listIssueComments: vi.fn().mockResolvedValue([]),
    createComment: vi.fn().mockResolvedValue({}),
    addLabels: vi.fn().mockResolvedValue({}),
    removeLabel: vi.fn().mockResolvedValue({}),
    listOpenPullRequests: vi.fn().mockResolvedValue([]),
    requestReviewers: vi.fn().mockResolvedValue({}),
    getCollaboratorPermission: vi.fn().mockResolvedValue({ permission: 'read' }),
    ...overrides,
  };
}

describe('WOCS Utils', () => {
  it('validates GitHub usernames', () => {
    expect(isValidGitHubUsername('shashankkshyp')).toBe(true);
    expect(isValidGitHubUsername('octo-cat')).toBe(true);
    expect(isValidGitHubUsername('-invalid')).toBe(false);
    expect(isValidGitHubUsername('invalid--name')).toBe(false);
    expect(isValidGitHubUsername('')).toBe(false);
  });

  it('extracts linked issue numbers from Closes/Fixes/Resolves', () => {
    expect(extractLinkedIssueNumbers('Closes #12, fixes #34 and Resolves #12')).toEqual([12, 34]);
    expect(extractLinkedIssueNumbers('No linked issue here')).toEqual([]);
    expect(extractLinkedIssueNumbers('Fixes #0 and closes #-5 and resolves #invalid')).toEqual([]);
  });

  it('strictly parses slash commands and rejects malformed prefixes', () => {
    expect(parseSlashCommand('/claim')).toBe('claim');
    expect(parseSlashCommand('/unclaim')).toBe('unclaim');
    expect(parseSlashCommand('/claimplease')).toBeNull();
    expect(parseSlashCommand('/unclaim-all')).toBeNull();
    expect(parseSlashCommand('Please /claim this')).toBeNull();
  });

  it('never invents difficulty labels during label merge', () => {
    const merged = mergeLabelsSafely(['wocs'], ['frontend'], ['enhancement']);
    expect(merged).toEqual(['wocs', 'frontend', 'enhancement']);
    expect(merged).not.toContain('lvl1');
    expect(merged).not.toContain('lvl2');
    expect(merged).not.toContain('lvl3');
  });
});

describe('WOCS Issue Instructions', () => {
  it('posts welcome instructions once and is idempotent', async () => {
    const client = createMockClient({
      listIssueComments: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ body: ISSUE_INSTRUCTIONS_BODY }]),
    });

    const event = {
      issue: {
        number: 10,
        title: 'Add dark mode toggle',
        body: 'Frontend UI improvement',
        labels: [{ name: 'wocs' }],
      },
    };

    const first = await handleIssueOpened(client, event);
    expect(first.commented).toBe(true);
    expect(client.createComment).toHaveBeenCalledWith(10, ISSUE_INSTRUCTIONS_BODY);

    const second = await handleIssueOpened(client, event);
    expect(second.commented).toBe(false);
    expect(client.createComment).toHaveBeenCalledTimes(1);
  });
});

describe('WOCS Issue Claim & Unclaim', () => {
  it('allows successful claim when user has fewer than 5 open issues', async () => {
    const client = createMockClient({
      getIssue: vi.fn().mockResolvedValue({
        number: 42,
        state: 'open',
        assignees: [],
        labels: [{ name: 'wocs' }, { name: 'lvl2' }],
      }),
      listOpenAssignedIssues: vi.fn().mockResolvedValue([{ number: 1 }, { number: 2 }]),
    });

    const res = await handleIssueComment(
      client,
      {
        issue: { number: 42 },
        comment: { body: '/claim', user: { login: 'alice', type: 'User' } },
      },
      { baseSha: 'abc123' }
    );

    expect(res.status).toBe('claimed');
    expect(client.addAssignees).toHaveBeenCalledWith(42, ['alice']);
    expect(client.addLabels).toHaveBeenCalledWith(42, ['claimed']);
    expect(client.releaseRepoLock).toHaveBeenCalled();
  });

  it('allows claim when user has 4 open assigned issues', async () => {
    const client = createMockClient({
      getIssue: vi.fn().mockResolvedValue({ number: 50, state: 'open', assignees: [], labels: [] }),
      listOpenAssignedIssues: vi.fn().mockResolvedValue([1, 2, 3, 4].map((n) => ({ number: n }))),
    });

    const res = await handleIssueComment(
      client,
      {
        issue: { number: 50 },
        comment: { body: '/claim', user: { login: 'alice', type: 'User' } },
      },
      { baseSha: 'abc123' }
    );

    expect(res.status).toBe('claimed');
    expect(res.openCount).toBe(5);
  });

  it('rejects claim when user has 5 open assigned issues', async () => {
    const client = createMockClient({
      getIssue: vi.fn().mockResolvedValue({ number: 51, state: 'open', assignees: [], labels: [] }),
      listOpenAssignedIssues: vi.fn().mockResolvedValue([1, 2, 3, 4, 5].map((n) => ({ number: n }))),
    });

    const res = await handleIssueComment(
      client,
      {
        issue: { number: 51 },
        comment: { body: '/claim', user: { login: 'alice', type: 'User' } },
      },
      { baseSha: 'abc123' }
    );

    expect(res.status).toBe('rejected-limit-reached');
    expect(client.addAssignees).not.toHaveBeenCalled();
    expect(client.releaseRepoLock).toHaveBeenCalled();
  });

  it('excludes closed issues from the 5-issue limit via GitHubClient.listOpenAssignedIssues', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Map(),
      text: async () =>
        JSON.stringify([
          { number: 1, state: 'open' },
          { number: 2, state: 'open', pull_request: {} }, // PRs must be excluded
        ]),
    });

    const gh = new GitHubClient({ token: 't', owner: 'o', repo: 'r', fetchImpl: fetchMock });
    const openIssues = await gh.listOpenAssignedIssues('alice');
    expect(fetchMock.mock.calls[0][0]).toContain('state=open');
    expect(openIssues).toHaveLength(1);
    expect(openIssues[0].number).toBe(1);
  });

  it('rejects claim on already claimed issue', async () => {
    const client = createMockClient({
      getIssue: vi.fn().mockResolvedValue({
        number: 42,
        state: 'open',
        assignees: [{ login: 'bob' }],
        labels: [{ name: 'claimed' }],
      }),
    });

    const res = await handleIssueComment(
      client,
      {
        issue: { number: 42 },
        comment: { body: '/claim', user: { login: 'alice', type: 'User' } },
      },
      { baseSha: 'abc123' }
    );

    expect(res.status).toBe('rejected-already-assigned');
    expect(client.addAssignees).not.toHaveBeenCalled();
  });

  it('serializes concurrent claims using atomic repo lock (422 retry)', async () => {
    let lockCalls = 0;
    const fetchMock = vi.fn().mockImplementation(async (url, init) => {
      if (init.method === 'POST' && url.endsWith('/git/refs')) {
        lockCalls += 1;
        if (lockCalls === 1) {
          return {
            ok: false,
            status: 422,
            headers: new Map(),
            text: async () => JSON.stringify({ message: 'Reference already exists' }),
          };
        }
        return {
          ok: true,
          status: 201,
          headers: new Map(),
          text: async () => JSON.stringify({ ref: 'refs/wocs/claim-lock' }),
        };
      }
      return { ok: true, status: 204, headers: new Map(), text: async () => '' };
    });

    const gh = new GitHubClient({ token: 't', owner: 'o', repo: 'r', fetchImpl: fetchMock });
    const lock = await gh.acquireRepoLock('sha123', { baseDelayMs: 1 });
    expect(lock.lockRef).toBe('refs/wocs/claim-lock');
    expect(lockCalls).toBe(2);
  });

  it('recovers a stale lock after expiryMs', async () => {
    let deletedStale = false;
    const staleDate = new Date(Date.now() - 300_000).toISOString();
    const fetchMock = vi.fn().mockImplementation(async (url, init) => {
      if (init.method === 'POST' && url.endsWith('/git/refs')) {
        if (!deletedStale) {
          return { ok: false, status: 422, headers: new Map(), text: async () => '{}' };
        }
        return { ok: true, status: 201, headers: new Map(), text: async () => '{}' };
      }
      if (init.method === 'GET' && url.endsWith('/git/ref/wocs/claim-lock')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ object: { sha: 'stale-sha' } }) };
      }
      if (init.method === 'GET' && url.endsWith('/git/commits/stale-sha')) {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          text: async () => JSON.stringify({ message: JSON.stringify({ ownerId: 'crashed-run', acquiredAt: staleDate }) }),
        };
      }
      if (init.method === 'DELETE' && url.endsWith('/git/refs/wocs/claim-lock')) {
        deletedStale = true;
        return { ok: true, status: 204, headers: new Map(), text: async () => '' };
      }
      return { ok: false, status: 404, headers: new Map(), text: async () => '' };
    });

    const gh = new GitHubClient({ token: 't', owner: 'o', repo: 'r', fetchImpl: fetchMock });
    const lock = await gh.acquireRepoLock('base-sha', { ownerId: 'new-run', expiryMs: 60_000, baseDelayMs: 1 });
    expect(deletedStale).toBe(true);
    expect(lock.ownerId).toBe('new-run');
  });

  it('protects active lock from being stolen and verifies ownership on release', async () => {
    const freshDate = new Date().toISOString();
    let deleteCalled = false;
    const fetchMock = vi.fn().mockImplementation(async (url, init) => {
      if (init.method === 'GET' && url.endsWith('/git/ref/wocs/claim-lock')) {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify({ object: { sha: 'active-sha' } }) };
      }
      if (init.method === 'GET' && url.endsWith('/git/commits/active-sha')) {
        return {
          ok: true,
          status: 200,
          headers: new Map(),
          text: async () => JSON.stringify({ message: JSON.stringify({ ownerId: 'other-run', acquiredAt: freshDate }) }),
        };
      }
      if (init.method === 'DELETE') {
        deleteCalled = true;
        return { ok: true, status: 204, headers: new Map(), text: async () => '' };
      }
      return { ok: false, status: 404, headers: new Map(), text: async () => '' };
    });

    const gh = new GitHubClient({ token: 't', owner: 'o', repo: 'r', fetchImpl: fetchMock });
    await gh.releaseRepoLock('refs/wocs/claim-lock', { ownerId: 'my-run' });
    expect(deleteCalled).toBe(false);
  });

  it('releases lock even when claim handler throws an error', async () => {
    const client = createMockClient({
      getIssue: vi.fn().mockRejectedValue(new Error('API down')),
    });

    await expect(
      handleIssueComment(
        client,
        {
          issue: { number: 42 },
          comment: { body: '/claim', user: { login: 'alice', type: 'User' } },
        },
        { baseSha: 'abc123' }
      )
    ).rejects.toThrow('API down');

    expect(client.releaseRepoLock).toHaveBeenCalled();
  });

  it('enforces unclaim authorization for contributor vs maintainer vs unauthorized user', async () => {
    const baseIssue = {
      number: 42,
      state: 'open',
      assignees: [{ login: 'alice' }],
      labels: [{ name: 'claimed' }, { name: 'wocs' }],
    };

    // Unauthorized user
    const unauthClient = createMockClient({
      getIssue: vi.fn().mockResolvedValue(baseIssue),
      getCollaboratorPermission: vi.fn().mockResolvedValue({ permission: 'read' }),
    });
    const unauthRes = await handleIssueComment(unauthClient, {
      issue: { number: 42 },
      comment: { body: '/unclaim', user: { login: 'charlie', type: 'User' } },
    });
    expect(unauthRes.status).toBe('rejected-unauthorized');
    expect(unauthClient.removeAssignees).not.toHaveBeenCalled();

    // Maintainer
    const maintClient = createMockClient({
      getIssue: vi.fn().mockResolvedValue(baseIssue),
      getCollaboratorPermission: vi.fn().mockResolvedValue({ permission: 'maintain' }),
    });
    const maintRes = await handleIssueComment(maintClient, {
      issue: { number: 42 },
      comment: { body: '/unclaim', user: { login: 'shashankkshyp', type: 'User' } },
    });
    expect(maintRes.status).toBe('unclaimed');
    expect(maintClient.removeAssignees).toHaveBeenCalledWith(42, ['alice']);
    expect(maintClient.removeLabel).toHaveBeenCalledWith(42, 'claimed');
  });
});

describe('WOCS PR Automation & Label Sync', () => {
  it('adds wocs label, propagates issue labels & difficulty, syncs assignee, and requests shashankkshyp', async () => {
    const client = createMockClient({
      getIssue: vi.fn().mockResolvedValue({
        number: 101,
        labels: [{ name: 'wocs' }, { name: 'lvl2' }, { name: 'frontend' }],
        assignees: [{ login: 'alice' }],
      }),
    });

    const res = await handlePullRequest(client, {
      action: 'opened',
      pull_request: {
        number: 202,
        title: 'Implement navbar',
        body: 'Closes #101',
        user: { login: 'alice' },
        labels: [],
        assignees: [],
        requested_reviewers: [],
      },
    });

    expect(res.labelsAdded).toEqual(expect.arrayContaining(['wocs', 'lvl2', 'frontend']));
    expect(res.assigneeSyncStatus).toBe('assigned:alice');
    expect(res.reviewerStatus).toBe('requested');
    expect(client.requestReviewers).toHaveBeenCalledWith(202, ['shashankkshyp']);
  });

  it('skips reviewer request when shashankkshyp is PR author', async () => {
    const client = createMockClient();
    const res = await handlePullRequest(client, {
      action: 'opened',
      pull_request: {
        number: 203,
        title: 'Maintainer fix',
        body: '',
        user: { login: 'shashankkshyp' },
        labels: [],
        assignees: [],
        requested_reviewers: [],
      },
    });

    expect(res.reviewerStatus).toBe('skipped');
    expect(client.requestReviewers).not.toHaveBeenCalled();
    expect(res.labelsAdded).toContain('wocs');
  });

  it('handles multiple linked issues with conflicting assignees without guessing', async () => {
    const client = createMockClient({
      getIssue: vi.fn().mockImplementation(async (num) => {
        if (num === 1) return { number: 1, labels: [{ name: 'lvl1' }], assignees: [{ login: 'alice' }] };
        if (num === 2) return { number: 2, labels: [{ name: 'lvl3' }], assignees: [{ login: 'bob' }] };
        return null;
      }),
    });

    const res = await handlePullRequest(client, {
      action: 'opened',
      pull_request: {
        number: 204,
        title: 'Combined PR',
        body: 'Closes #1\nFixes #2',
        user: { login: 'alice' },
        labels: [],
        assignees: [],
        requested_reviewers: [],
      },
    });

    expect(res.assigneeSyncStatus).toBe('conflict');
    expect(client.addAssignees).not.toHaveBeenCalled();
    expect(client.createComment).toHaveBeenCalled();
  });

  it('handles fork PR reviewer permission errors gracefully', async () => {
    const client = createMockClient({
      requestReviewers: vi.fn().mockRejectedValue(new GitHubApiError('Forbidden', 403)),
    });

    const res = await handlePullRequest(client, {
      action: 'opened',
      pull_request: {
        number: 205,
        title: 'Fork PR',
        body: '',
        user: { login: 'external-contributor' },
        labels: [],
        assignees: [],
        requested_reviewers: [],
      },
    });

    expect(res.reviewerStatus).toBe('error:403');
  });

  it('synchronizes issue label changes to linked open PRs', async () => {
    const client = createMockClient({
      listOpenPullRequests: vi.fn().mockResolvedValue([
        { number: 301, body: 'Resolves #99', labels: [{ name: 'wocs' }] },
        { number: 302, body: 'Closes #100', labels: [{ name: 'wocs' }] },
      ]),
    });

    const res = await handleIssueLabelSync(client, {
      issue: {
        number: 99,
        labels: [{ name: 'wocs' }, { name: 'lvl3' }, { name: 'backend' }],
      },
    });

    expect(res.updatedPrs).toEqual([{ prNumber: 301, addedLabels: ['lvl3', 'backend'], removedLabels: [] }]);
    expect(client.addLabels).toHaveBeenCalledWith(301, ['lvl3', 'backend']);
    expect(client.addLabels).not.toHaveBeenCalledWith(302, expect.anything());
  });

  it('removes unlabeled issue labels from multiple linked PRs, handles difficulty transitions, and protects wocs', async () => {
    const client = createMockClient({
      listOpenPullRequests: vi.fn().mockResolvedValue([
        { number: 401, body: 'Closes #99', labels: [{ name: 'wocs' }, { name: 'lvl2' }, { name: 'custom-pr-label' }] },
        { number: 402, body: 'Fixes #99', labels: [{ name: 'wocs' }, { name: 'lvl2' }] },
      ]),
    });

    const res = await handleIssueLabelSync(client, {
      action: 'unlabeled',
      label: { name: 'lvl2' },
      issue: {
        number: 99,
        labels: [{ name: 'wocs' }, { name: 'lvl3' }],
      },
    });

    expect(res.updatedPrs).toEqual([
      { prNumber: 401, addedLabels: ['lvl3'], removedLabels: ['lvl2'] },
      { prNumber: 402, addedLabels: ['lvl3'], removedLabels: ['lvl2'] },
    ]);
    expect(client.removeLabel).toHaveBeenCalledWith(401, 'lvl2');
    expect(client.removeLabel).toHaveBeenCalledWith(402, 'lvl2');

    // Never remove wocs even if unlabeled on the issue
    const wocsRes = await handleIssueLabelSync(client, {
      action: 'unlabeled',
      label: { name: 'wocs' },
      issue: { number: 99, labels: [] },
    });
    expect(wocsRes.updatedPrs).toEqual([]);
  });
});
