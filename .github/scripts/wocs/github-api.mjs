/**
 * Lightweight GitHub REST API client with retry/rate-limit handling
 * and repository-wide atomic Git ref locking.
 */

const DEFAULT_API_BASE = 'https://api.github.com';

export class GitHubApiError extends Error {
  constructor(message, status, data = null) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
    this.data = data;
  }
}

export class GitHubClient {
  /**
   * @param {object} options
   * @param {string} options.token
   * @param {string} options.owner
   * @param {string} options.repo
   * @param {typeof fetch} [options.fetchImpl]
   * @param {string} [options.apiBase]
   */
  constructor({ token, owner, repo, fetchImpl = fetch, apiBase = DEFAULT_API_BASE }) {
    this.token = token;
    this.owner = owner;
    this.repo = repo;
    this.fetchImpl = fetchImpl;
    this.apiBase = apiBase.replace(/\/$/, '');
  }

  async request(method, path, body = undefined, { maxRetries = 3 } = {}) {
    const url = path.startsWith('http') ? path : `${this.apiBase}${path}`;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const headers = {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'nexus-wocs-bot',
      };
      if (this.token) {
        headers.Authorization = `Bearer ${this.token}`;
      }
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }

      const res = await this.fetchImpl(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });

      const text = await res.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }

      if (res.ok) {
        return data;
      }

      const isRateLimit = res.status === 429 || (res.status === 403 && res.headers?.get?.('x-ratelimit-remaining') === '0');
      const isTransient = res.status >= 500 || isRateLimit;
      if (isTransient && attempt < maxRetries) {
        const delayMs = 500 * Math.pow(2, attempt);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }

      throw new GitHubApiError(
        `GitHub API ${method} ${path} failed with ${res.status}: ${data?.message || text || 'Unknown error'}`,
        res.status,
        data
      );
    }
  }

  async paginate(path) {
    const results = [];
    let page = 1;
    const sep = path.includes('?') ? '&' : '?';
    while (true) {
      const items = await this.request('GET', `${path}${sep}per_page=100&page=${page}`);
      if (!Array.isArray(items) || items.length === 0) break;
      results.push(...items);
      if (items.length < 100) break;
      page += 1;
    }
    return results;
  }

  getIssue(issueNumber) {
    return this.request('GET', `/repos/${this.owner}/${this.repo}/issues/${issueNumber}`);
  }

  async listOpenAssignedIssues(username) {
    const items = await this.paginate(
      `/repos/${this.owner}/${this.repo}/issues?state=open&assignee=${encodeURIComponent(username)}`
    );
    // GitHub's /issues endpoint returns both issues and PRs; exclude PRs
    return items.filter((item) => !item.pull_request);
  }

  addAssignees(issueNumber, assignees) {
    return this.request('POST', `/repos/${this.owner}/${this.repo}/issues/${issueNumber}/assignees`, { assignees });
  }

  removeAssignees(issueNumber, assignees) {
    return this.request('DELETE', `/repos/${this.owner}/${this.repo}/issues/${issueNumber}/assignees`, { assignees });
  }

  listIssueComments(issueNumber) {
    return this.paginate(`/repos/${this.owner}/${this.repo}/issues/${issueNumber}/comments`);
  }

  createComment(issueNumber, body) {
    return this.request('POST', `/repos/${this.owner}/${this.repo}/issues/${issueNumber}/comments`, { body });
  }

  setLabels(issueNumber, labels) {
    return this.request('PUT', `/repos/${this.owner}/${this.repo}/issues/${issueNumber}/labels`, { labels });
  }

  addLabels(issueNumber, labels) {
    return this.request('POST', `/repos/${this.owner}/${this.repo}/issues/${issueNumber}/labels`, { labels });
  }

  removeLabel(issueNumber, label) {
    return this.request(
      'DELETE',
      `/repos/${this.owner}/${this.repo}/issues/${issueNumber}/labels/${encodeURIComponent(label)}`
    );
  }

  getPullRequest(prNumber) {
    return this.request('GET', `/repos/${this.owner}/${this.repo}/pulls/${prNumber}`);
  }

  listOpenPullRequests() {
    return this.paginate(`/repos/${this.owner}/${this.repo}/pulls?state=open`);
  }

  requestReviewers(prNumber, reviewers) {
    return this.request('POST', `/repos/${this.owner}/${this.repo}/pulls/${prNumber}/requested_reviewers`, {
      reviewers,
    });
  }

  getCollaboratorPermission(username) {
    return this.request(
      'GET',
      `/repos/${this.owner}/${this.repo}/collaborators/${encodeURIComponent(username)}/permission`
    );
  }

  getRef(refPath) {
    return this.request('GET', `/repos/${this.owner}/${this.repo}/git/ref/${refPath.replace(/^refs\//, '')}`);
  }

  getCommit(commitSha) {
    return this.request('GET', `/repos/${this.owner}/${this.repo}/git/commits/${commitSha}`);
  }

  createCommit({ message, tree, parents }) {
    return this.request('POST', `/repos/${this.owner}/${this.repo}/git/commits`, {
      message,
      tree,
      parents,
    });
  }

  async readLockMetadata(lockRef = 'refs/wocs/claim-lock') {
    try {
      const refData = await this.getRef(lockRef);
      const sha = refData?.object?.sha;
      if (!sha) return null;
      const commit = await this.getCommit(sha);
      if (!commit?.message) return { sha, ownerId: null, acquiredAt: null };
      try {
        const parsed = JSON.parse(commit.message);
        return {
          sha,
          ownerId: parsed.ownerId || null,
          acquiredAt: parsed.acquiredAt || null,
          expiresAt: parsed.expiresAt || null,
        };
      } catch {
        return { sha, ownerId: null, acquiredAt: null, expiresAt: null };
      }
    } catch (err) {
      if (err instanceof GitHubApiError && err.status === 404) {
        return null;
      }
      throw err;
    }
  }

  /**
   * Acquires a repository-wide atomic lock using GitHub's atomic createRef API.
   * Stores ownerId, acquiredAt, and expiresAt in a lock commit for lease-based stale-lock recovery.
   * @param {string} baseSha - A valid commit SHA in the repository
   * @param {object} [options]
   */
  async acquireRepoLock(
    baseSha,
    {
      lockRef = 'refs/wocs/claim-lock',
      ownerId = `${process.env.GITHUB_RUN_ID || 'local'}-${process.env.GITHUB_RUN_ATTEMPT || '1'}`,
      expiryMs = 120_000,
      maxWaitAttempts = 8,
      baseDelayMs = 400,
    } = {}
  ) {
    const buildLockSha = async () => {
      let lockSha = baseSha;
      try {
        const baseCommit = await this.getCommit(baseSha);
        if (baseCommit?.tree?.sha) {
          const now = Date.now();
          const lockCommit = await this.createCommit({
            message: JSON.stringify({
              ownerId,
              acquiredAt: new Date(now).toISOString(),
              expiresAt: new Date(now + expiryMs).toISOString(),
            }),
            tree: baseCommit.tree.sha,
            parents: [baseSha],
          });
          if (lockCommit?.sha) {
            lockSha = lockCommit.sha;
          }
        }
      } catch {
        // Fall back to baseSha if commit metadata creation is unavailable
      }
      return lockSha;
    };

    const lockSha = await buildLockSha();

    for (let attempt = 0; attempt < maxWaitAttempts; attempt++) {
      try {
        await this.request('POST', `/repos/${this.owner}/${this.repo}/git/refs`, {
          ref: lockRef,
          sha: lockSha,
        });
        return { lockRef, ownerId };
      } catch (err) {
        if (err instanceof GitHubApiError && err.status === 422) {
          const meta = await this.readLockMetadata(lockRef);
          const expiresMs = meta?.expiresAt
            ? Date.parse(meta.expiresAt)
            : meta?.acquiredAt
              ? Date.parse(meta.acquiredAt) + expiryMs
              : NaN;
          const isExpired = Number.isFinite(expiresMs) && Date.now() > expiresMs;

          if (isExpired) {
            try {
              await this.request('DELETE', `/repos/${this.owner}/${this.repo}/git/refs/${lockRef.replace(/^refs\//, '')}`);
            } catch (delErr) {
              if (!(delErr instanceof GitHubApiError && delErr.status === 404)) {
                throw delErr;
              }
            }
            continue;
          }

          // Active lock held by another workflow; wait with jitter and retry
          const jitter = Math.floor(Math.random() * 200);
          await new Promise((r) => setTimeout(r, baseDelayMs * (attempt + 1) + jitter));
          continue;
        }
        throw err;
      }
    }
    throw new Error('Could not acquire repository-wide claim lock after maximum retries.');
  }

  /**
   * Renews the lease on an active lock owned by `ownerId`.
   */
  async renewRepoLock(baseSha, { lockRef = 'refs/wocs/claim-lock', ownerId, expiryMs = 120_000 } = {}) {
    const meta = await this.readLockMetadata(lockRef);
    if (!meta || (meta.ownerId && meta.ownerId !== ownerId)) {
      return false;
    }
    const baseCommit = await this.getCommit(baseSha);
    if (!baseCommit?.tree?.sha) return false;
    const now = Date.now();
    const lockCommit = await this.createCommit({
      message: JSON.stringify({
        ownerId,
        acquiredAt: meta.acquiredAt || new Date(now).toISOString(),
        expiresAt: new Date(now + expiryMs).toISOString(),
      }),
      tree: baseCommit.tree.sha,
      parents: [meta.sha || baseSha],
    });
    if (!lockCommit?.sha) return false;
    await this.request('PATCH', `/repos/${this.owner}/${this.repo}/git/refs/${lockRef.replace(/^refs\//, '')}`, {
      sha: lockCommit.sha,
      force: false,
    });
    return true;
  }

  async releaseRepoLock(lockRef = 'refs/wocs/claim-lock', { ownerId } = {}) {
    if (ownerId) {
      const meta = await this.readLockMetadata(lockRef);
      if (!meta) return;
      if (meta.ownerId && meta.ownerId !== ownerId) {
        // Do not delete a lock owned by another active workflow
        return;
      }
    }
    try {
      await this.request('DELETE', `/repos/${this.owner}/${this.repo}/git/refs/${lockRef.replace(/^refs\//, '')}`);
    } catch (err) {
      if (err instanceof GitHubApiError && err.status === 404) {
        return;
      }
      throw err;
    }
  }
}
