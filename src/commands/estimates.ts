import { z } from "zod";

import { CliError, ConfigError } from "../errors.ts";
import { executeGraphql, type ExecuteOptions } from "../graphql/client.ts";
import { TEAM_ESTIMATES } from "../graphql/documents.ts";
import { credentialOptions } from "./shared.ts";

const settings = z.object({
  id: z.string(),
  issueEstimationType: z.enum(["notUsed", "linear", "fibonacci", "exponential", "tShirt"]),
  issueEstimationAllowZero: z.boolean(),
  issueEstimationExtended: z.boolean(),
});

// Read once per destination team and plan. Linear owns scale mapping, so preserve
// the exact request and compare the returned value instead of guessing a scale.
export async function estimateSettings(
  id: string,
  inputs: Record<string, unknown>[],
  options: ExecuteOptions | { debug?: boolean },
) {
  const values = inputs.map((input) => input.estimate).filter((value) => value != null);
  if (!values.length) return {};
  const data = await executeGraphql<{ team: unknown }>(
    TEAM_ESTIMATES,
    { id },
    "credential" in options ? options : await credentialOptions(options.debug),
  );
  const parsed = settings.safeParse(data.team);
  if (!parsed.success || parsed.data.id !== id)
    throw new ConfigError("Cannot verify team estimate settings.");
  const team = parsed.data;
  if (team.issueEstimationType === "notUsed")
    throw new ConfigError("Estimates are disabled for this team.");
  if (!team.issueEstimationAllowZero && values.includes(0))
    throw new ConfigError("This team does not allow zero estimates.");
  return { estimateSettings: team };
}

interface EstimateResult {
  id: string;
  identifier: string;
  estimate: number | null;
}

export class EstimateAdjustmentError extends CliError {
  override readonly type = "EstimateAdjustmentError";
  constructor(
    readonly details: { identifier: string; requested: number | null; returned: number | null }[],
  ) {
    super(
      "Write succeeded with different estimates. " +
        details
          .map((d) => `${d.identifier} requested ${d.requested}, returned ${d.returned}`)
          .join(", ") +
        ". Inspect before any further write.",
    );
  }
}

export function checkEstimates(rows: { requested: unknown; issue: EstimateResult; id?: string }[]) {
  const adjustments = [];
  for (const { requested, issue, id } of rows) {
    if (requested === undefined) continue;
    if (
      !issue?.id ||
      !issue.identifier ||
      (id && issue.id !== id) ||
      (issue.estimate !== null && !Number.isFinite(issue.estimate)) ||
      (requested !== null && typeof requested !== "number")
    )
      throw new CliError(
        "Estimate outcome uncertain. Inspect the affected issues before retrying.",
      );
    if (requested !== issue.estimate)
      adjustments.push({ identifier: issue.identifier, requested, returned: issue.estimate });
  }
  if (adjustments.length) throw new EstimateAdjustmentError(adjustments);
}
