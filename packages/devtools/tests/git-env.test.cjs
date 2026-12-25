// Tests and hooks must leave the repository they run in alone (#656). "Victim" below is a scratch repository standing in
// for the real one, with a linked worktree: git exports GIT_DIR to hooks only in linked worktrees.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createScratchRepo, git, gitEnv } = require('./helpers/git.cjs');

const ROOT = path.resolve(__dirname, '../../..');
const HUSKY_DIR = path.join(ROOT, '.husky');

function createVictim(t) {
  const main = createScratchRepo(t);
  git(main, 'commit', '--allow-empty', '-m', 'first');
  const worktree = path.join(main, 'linked');
  git(main, 'worktree', 'add', worktree, '-b', 'linked');
  const commonDir = path.join(main, '.git');
  const gitDir = path.join(commonDir, 'worktrees', 'linked');
  const hookEnv = {
    GIT_DIR: gitDir,
    GIT_INDEX_FILE: path.join(gitDir, 'index'),
    GIT_WORK_TREE: worktree,
    GIT_COMMON_DIR: commonDir,
    GIT_OBJECT_DIRECTORY: path.join(commonDir, 'objects'),
    GIT_CONFIG: path.join(commonDir, 'config'),
    GIT_CONFIG_PARAMETERS: "'user.name'='Leaked'",
    GIT_NAMESPACE: 'leaked',
    GIT_PREFIX: '',
  };
  return { commonDir, hookEnv, worktree };
}

/** Every file of the git directory (config, refs, objects, index) with its contents. */
function snapshot(dir) {
  return Object.fromEntries(
    fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .sort()
      .map((file) => [path.relative(dir, file), fs.readFileSync(file, 'base64')])
  );
}

function withProcessEnv(vars, run) {
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  Object.assign(process.env, vars);
  try {
    return run();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('git helper: ignores the git variables a hook exports', (t) => {
  const { commonDir, hookEnv } = createVictim(t);

  // One variable at a time too: GIT_DIR hides what the others would do.
  for (const vars of [hookEnv, ...Object.entries(hookEnv).map(([key, value]) => ({ [key]: value }))]) {
    const label = Object.keys(vars).join(', ');
    const before = snapshot(commonDir);
    const repo = withProcessEnv(vars, () => {
      const dir = createScratchRepo(t);
      fs.writeFileSync(path.join(dir, 'file.txt'), label);
      git(dir, 'add', 'file.txt');
      git(dir, 'config', 'swatchwatch.probe', 'yes');
      git(dir, 'commit', '-m', 'probe');
      return dir;
    });
    assert.deepEqual(snapshot(commonDir), before, `the other repository changed with ${label} set`);
    assert.equal(git(repo, 'log', '--format=%an %s').trim(), 'Scratch Repo probe');
  }
});

test('git helper: refuses to run without an absolute working directory', () => {
  assert.throws(() => git(undefined, 'status'), /absolute working directory/);
  assert.throws(() => git('.', 'status'), /absolute working directory/);
});

test('generate-commit-msg tests: leave the repository of the calling hook unchanged', (t) => {
  const { commonDir, hookEnv } = createVictim(t);
  const before = snapshot(commonDir);
  const env = { ...process.env, ...hookEnv };
  delete env.NODE_TEST_CONTEXT; // or the nested runner reports to this one

  execFileSync(process.execPath, ['--test', path.join(__dirname, 'generate-commit-msg.test.cjs')], {
    env,
    stdio: 'pipe',
  });

  assert.deepEqual(snapshot(commonDir), before);
});

for (const hook of ['pre-commit', 'pre-push']) {
  test(`${hook}: runs npm without the git variables of the hook`, (t) => {
    const { hookEnv, worktree } = createVictim(t);
    // pre-push only builds when the last commit touched a workspace.
    fs.mkdirSync(path.join(worktree, 'packages/shared'), { recursive: true });
    fs.writeFileSync(path.join(worktree, 'packages/shared/index.ts'), '');
    git(worktree, 'add', '.');
    git(worktree, 'commit', '-m', 'touch shared');

    const bin = createScratchRepo(t);
    const log = path.join(bin, 'npm-env.txt');
    fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\nenv >> "${log}"\n`, { mode: 0o755 });

    // GIT_CONFIG and the pseudo-config stay out: git itself never exports the first, and only -c sets the second.
    const { GIT_DIR, GIT_INDEX_FILE, GIT_PREFIX } = hookEnv;
    execFileSync('sh', ['-e', path.join(HUSKY_DIR, hook)], {
      cwd: worktree,
      env: gitEnv({ GIT_DIR, GIT_INDEX_FILE, GIT_PREFIX, PATH: `${bin}:${process.env.PATH}` }),
      stdio: 'pipe',
    });

    const npmEnv = fs.readFileSync(log, 'utf8');
    assert.match(npmEnv, /^PATH=/m);
    assert.doesNotMatch(npmEnv, /^GIT_(DIR|INDEX_FILE|PREFIX)=/m);
  });
}

test('tests run git only through helpers/git.cjs', () => {
  const SKIP = new Set(['node_modules', 'dist', 'out', '.next', '.expo', 'ios', 'android']);
  const TEST_FILE = /(\.(test|spec)\.|[\\/](tests?|e2e|__tests__)[\\/]).*(?<=\.([cm]?[jt]sx?|sh))$/;
  const RUNS_GIT = /\b(exec|spawn)\w*\(\s*['"`]git\b|\bsimple-git\b/;
  const allowed = path.join(__dirname, 'helpers', 'git.cjs');

  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory() && !SKIP.has(entry.name)) walk(file);
      else if (entry.isFile() && TEST_FILE.test(path.relative(ROOT, file))) files.push(file);
    }
  };
  for (const dir of ['apps', 'packages', 'scripts']) walk(path.join(ROOT, dir));
  assert.ok(files.includes(__filename) && files.includes(allowed), 'the search should find the test files');

  const offenders = files.filter((file) => file !== allowed && RUNS_GIT.test(fs.readFileSync(file, 'utf8')));
  assert.deepEqual(offenders.map((file) => path.relative(ROOT, file)), []);
});
