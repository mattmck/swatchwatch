/** The deploy scripts that know about the Flex Consumption app (#885), with `az`, `terraform` and `curl` faked. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPTS = path.resolve(__dirname, '../../../.github/scripts');

function run(script, args, fakes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flex-deploy-'));
  for (const [name, body] of Object.entries(fakes)) {
    fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  }
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, SMOKE_ATTEMPTS: '2', SMOKE_DELAY_SECONDS: '0' };
  const result = spawnSync('bash', [path.join(SCRIPTS, script), ...args], { env, encoding: 'utf8' });
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: result.status, out: result.stdout + result.stderr };
}

const app = (address, name) => ({
  address,
  values: { name, resource_group_name: 'rg', app_settings: { SHARED: 'yes', SECRET: 'hidden-value' } },
});
const CURRENT = app('azurerm_linux_function_app.main', 'current-app');
const FLEX = app('azurerm_function_app_flex_consumption.main[0]', 'flex-app');

/** `live` maps an app name to its settings, as `az` would list them. */
function checkSettings(resources, live) {
  const cases = Object.entries(live).map(([name, settings]) => {
    const list = Object.entries(settings).map(([key, value]) => ({ name: key, value }));
    return `*"--name ${name} "*) echo '${JSON.stringify(list)}' ;;`;
  });
  return run('check-function-app-settings.sh', ['infrastructure'], {
    terraform: `echo '${JSON.stringify({ values: { root_module: { resources } } })}'`,
    az: `case "$* " in ${cases.join(' ')} *) exit 9 ;; esac`,
  });
}
const GOOD = { SHARED: 'yes', SECRET: 'hidden-value', EXTRA: 'platform' };

test('settings check: only the current app while there is no Flex app', () => {
  const { status, out } = checkSettings([CURRENT], { 'current-app': GOOD });
  assert.equal(status, 0, out);
  assert.doesNotMatch(out, /flex/i);
});

test('settings check: covers both apps', () => {
  const { status, out } = checkSettings([CURRENT, FLEX], { 'current-app': GOOD, 'flex-app': GOOD });
  assert.equal(status, 0, out);
  assert.match(out, /current-app[\s\S]*flex-app/);
});

test('settings check: a wrong or missing setting on either app fails, without printing values', () => {
  const flexWrong = checkSettings([CURRENT, FLEX], { 'current-app': GOOD, 'flex-app': { SHARED: 'yes', SECRET: 'other' } });
  assert.equal(flexWrong.status, 1);
  assert.match(flexWrong.out, /differs: SECRET/);
  assert.doesNotMatch(flexWrong.out, /hidden-value/);

  const currentWrong = checkSettings([CURRENT, FLEX], { 'current-app': { SHARED: 'yes' }, 'flex-app': GOOD });
  assert.equal(currentWrong.status, 1);
  assert.match(currentWrong.out, /missing: SECRET[\s\S]*flex-app with the applied values/);
});

test('settings check: fails when the current app is not in the state or cannot be read', () => {
  assert.equal(checkSettings([], {}).status, 1);
  assert.notEqual(checkSettings([CURRENT], {}).status, 0);
});

const smoke = (finishes, account) =>
  run('smoke-check-flex-app.sh', ['https://flex.example/api'], {
    curl: `case "$*" in *reference/finishes) printf ${finishes} ;; *"Bearer dev:1"*/account) printf ${account} ;; *) printf 000 ;; esac`,
  });

test('smoke check: passes when the app serves data and refuses a local-development token', () => {
  assert.equal(smoke(200, 401).status, 0);
});

test('smoke check: fails when the app does not answer, or accepts the token', () => {
  assert.equal(smoke(503, 401).status, 1);
  const accepted = smoke(200, 200);
  assert.equal(accepted.status, 1);
  assert.match(accepted.out, /Send no users to it/);
});

/** A fake `az` that keeps the update strategy in a file and logs each `set`. `sticks: false` ignores the change. */
function ensureRolling(initial, { sticks = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flex-rolling-'));
  fs.writeFileSync(path.join(dir, 'type'), initial);
  const result = run('ensure-rolling-updates.sh', ['rg', 'flex-app'], {
    az: `case "$4" in show) cat ${dir}/type ;; set) echo set >> ${dir}/sets; ${sticks ? `printf RollingUpdate > ${dir}/type;` : ''} echo RollingUpdate ;; *) exit 9 ;; esac`,
  });
  const sets = fs.existsSync(path.join(dir, 'sets')) ? fs.readFileSync(path.join(dir, 'sets'), 'utf8').trim().split('\n').length : 0;
  fs.rmSync(dir, { recursive: true, force: true });
  return { ...result, sets };
}

test('rolling updates: writes nothing when they are on, since a write updates the app', () => {
  const { status, sets } = ensureRolling('RollingUpdate');
  assert.deepEqual([status, sets], [0, 0]);
});

test('rolling updates: turns them on when Azure has the default, and fails when that does not stick', () => {
  const turnedOn = ensureRolling('Recreate');
  assert.deepEqual([turnedOn.status, turnedOn.sets], [0, 1], turnedOn.out);
  assert.equal(ensureRolling('Recreate', { sticks: false }).status, 1);
});
