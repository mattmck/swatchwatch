const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const WORKFLOWS = path.resolve(__dirname, '../../../.github/workflows');
const read = (file) => fs.readFileSync(path.join(WORKFLOWS, file), 'utf8');

// #945: `inputs.apply || true` is true when the box is unticked, so a plan-only run applied.
for (const file of ['deploy-infra-dev.yml', 'deploy-infra-prod.yml']) {
  test(`${file}: the apply checkbox is passed on as it is`, () => {
    const passed = read(file).match(/^ {6}apply: (.*)$/m);
    assert.equal(passed?.[1], '${{ inputs.apply }}');
  });
}

test('no workflow turns an unticked input into true', () => {
  const wrong = fs
    .readdirSync(WORKFLOWS)
    .filter((file) => /inputs\.\w+\s*\|\|\s*'?true\b/.test(read(file)));
  assert.deepEqual(wrong, []);
});

test('deploy-infra.yml applies only when apply is set', () => {
  assert.match(read('deploy-infra.yml'), /- name: Terraform apply\n\s+if: \$\{\{ inputs\.apply \}\}/);
});
