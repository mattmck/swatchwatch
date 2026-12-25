// The only way tests may run git (see docs/agents/dev-commands.md).
//
// Git exports GIT_DIR, GIT_INDEX_FILE and friends to the hooks it runs, and the pre-commit hook runs these tests. A
// child git that inherits them ignores its working directory and acts on the repository being committed to: `git init`
// and `git config` in a temporary folder then rewrite the real .git/config (#656).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** process.env without any GIT_* variable, isolated from user and system git config, plus `extra`. */
function gitEnv(extra = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  return {
    ...env,
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    // The identity lives in the environment, so no test needs to write user.name / user.email to a config file.
    GIT_AUTHOR_NAME: 'Scratch Repo',
    GIT_AUTHOR_EMAIL: 'scratch@example.invalid',
    GIT_COMMITTER_NAME: 'Scratch Repo',
    GIT_COMMITTER_EMAIL: 'scratch@example.invalid',
    ...extra,
  };
}

/** Run git in `cwd` (absolute, required) with the clean environment; returns stdout. */
function git(cwd, ...args) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) {
    throw new Error(`git() needs an absolute working directory, got ${cwd}`);
  }
  return execFileSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** A new empty repository in the temporary folder, removed when the test `t` ends. */
function createScratchRepo(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'swatchwatch-git-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init');
  return dir;
}

module.exports = { createScratchRepo, git, gitEnv };
