import { toRecord } from "./capture-evidence";

/**
 * Which Azure OpenAI deployment reads the labels of one capture session (#625). Normally the app
 * setting chain `AZURE_OPENAI_DEPLOYMENT_LABEL` → `_HEX` → `AZURE_OPENAI_DEPLOYMENT` decides; an
 * admin's evaluation run may name another one for its own sessions with `labelDeployment` on
 * `POST /api/capture/start`, so comparing reader models needs no app-setting change.
 */

/** App setting: comma list of the deployments an admin may name; empty = the option is off. */
export const EVAL_LABEL_DEPLOYMENTS_ENV = "AZURE_OPENAI_EVAL_LABEL_DEPLOYMENTS";

export function listEvalLabelDeployments(env: NodeJS.ProcessEnv = process.env): string[] {
  const names = (env[EVAL_LABEL_DEPLOYMENTS_ENV] ?? "").split(",").map((name) => name.trim());
  return [...new Set(names.filter((name) => name.length > 0))];
}

export type LabelDeploymentChoice =
  | { ok: true; deployment: string | null }
  | { ok: false; status: 400 | 403; error: string };

/**
 * The deployment a session start asks for: null when the request names none. Only an admin may
 * name one (403, the `withAdmin` answer, before the value is looked at, so another caller learns
 * nothing about the list), and only one on the allow-list, spelled exactly as there (400).
 */
export function chooseLabelDeployment(
  requested: unknown,
  role: string | undefined,
  env: NodeJS.ProcessEnv = process.env
): LabelDeploymentChoice {
  if (requested === undefined || requested === null) return { ok: true, deployment: null };
  if (role !== "admin") return { ok: false, status: 403, error: "Admin role required" };
  if (typeof requested !== "string" || !listEvalLabelDeployments(env).includes(requested)) {
    return { ok: false, status: 400, error: "labelDeployment is not an allowed evaluation deployment on this host" };
  }
  return { ok: true, deployment: requested };
}

/**
 * The choice stored with the session (`metadata.labelReader.deployment`, written by
 * `POST /api/capture/start` only; a client-sent `metadata.labelReader` is dropped there), or null.
 * It counts for an admin caller only, so no session row can give another user a choice of model.
 */
export function sessionLabelDeployment(
  metadata: Record<string, unknown> | null,
  role: string | undefined
): string | null {
  if (role !== "admin") return null;
  const deployment = toRecord(toRecord(metadata).labelReader).deployment;
  return typeof deployment === "string" && deployment.length > 0 ? deployment : null;
}

/**
 * The deployments that answered the label reads of these frames, sorted and without repeats: the
 * sticker read (`quality_json.ai.sticker.deployment`) and the OCR text parse
 * (`quality_json.ai.llmDeployment`).
 */
export function labelDeploymentsFromFrames(
  frames: ReadonlyArray<{ quality: Record<string, unknown> | null }>
): string[] {
  const names = new Set<string>();
  for (const frame of frames) {
    const ai = toRecord(toRecord(frame.quality).ai);
    for (const name of [toRecord(ai.sticker).deployment, ai.llmDeployment]) {
      if (typeof name === "string" && name.length > 0) names.add(name);
    }
  }
  return [...names].sort();
}
