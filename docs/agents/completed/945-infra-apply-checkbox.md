# Unticking "Apply Terraform changes" now only shows the plan (#945)

- `deploy-infra-dev.yml` and `deploy-infra-prod.yml` passed `inputs.apply || true`, which is always true, so a manual
  run meant to show the plan applied it. Both now pass `inputs.apply` as it is.
- A run without apply still refreshes the Terraform state; it changes no Azure resource.
- Test: `packages/devtools/tests/infra-apply-input.test.cjs`.
