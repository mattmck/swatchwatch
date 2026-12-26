const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (name) => fs.readFileSync(path.resolve(__dirname, '../../../.github/workflows', name), 'utf8');

for (const env of ['dev', 'prod']) {
  // `inputs.apply || true` is always true, so an unticked box still applied.
  test(`deploy-infra-${env}: passes the "apply" box on as it is`, () => {
    const lines = read(`deploy-infra-${env}.yml`).match(/^ +apply: .+$/gm);
    assert.deepEqual(lines, ['      apply: ${{ inputs.apply }}']);
  });
}

test('deploy-infra: the apply step runs only when "apply" is on', () => {
  const steps = read('deploy-infra.yml').split(/^ {6}- /m).slice(1);
  const applying = steps.filter((step) => /terraform\b.* apply\b/.test(step) && !step.includes('apply -refresh-only'));
  assert.equal(applying.length, 1);
  assert.match(applying[0], /^ +if: \$\{\{ inputs\.apply \}\}$/m);
});
