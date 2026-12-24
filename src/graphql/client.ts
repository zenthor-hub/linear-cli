import { LINEAR_GRAPHQL_ENDPOINT, resolveCredential, type Credential } from "../config.ts";
import { LinearGraphqlError, LinearHttpError, type GraphqlError } from "../errors.ts";
import { redactForAudit, redactHeaders, redactText } from "../output/redact.ts";
import { documentContainsMutation } from "../safety/mutation.ts";
import { computeBackoffMs, RETRYABLE_STATUS, sleep } from "./retry.ts";

export interface GraphqlResponse<T> {
  data?: T;
  errors?: GraphqlError[];
}

export interface ExecuteOptions {
  /** A successful read retry updates this for later calls sharing the options. */
  credential: Credential;
  debug?: boolean;
  /** Max retries for rate-limit / transient server errors. Default 3. */
  maxRetries?: number;
  /** Keep reviewed reads and writes bound to the exact same credential. */
  refreshOnUnauthorized?: boolean;
}

/**
 * Shared GraphQL executor. Treats a populated `errors` array as a failure even
 * when the HTTP status is 200, and only returns `data` after all error checks.
 */
async function postGraphql(
  query: string,
  variables: Record<string, unknown>,
  credential: Credential,
  options: ExecuteOptions,
  canRetry: boolean,
): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: credential.authorizationHeader,
  };

  if (options.debug) {
    process.stderr.write(
      `[debug] POST ${LINEAR_GRAPHQL_ENDPOINT}\n` +
        `[debug] headers ${JSON.stringify(redactHeaders(headers))}\n` +
        `[debug] variables ${redactText(JSON.stringify(redactForAudit(variables)), [credential.raw])}\n`,
    );
  }

  const maxRetries = options.maxRetries ?? 3;
  const requestBody = JSON.stringify({ query, variables });

  let response: Response;
  for (let attempt = 0; ; attempt++) {
    response = await fetch(LINEAR_GRAPHQL_ENDPOINT, {
      method: "POST",
      headers,
      body: requestBody,
    });

    if (canRetry && RETRYABLE_STATUS.has(response.status) && attempt < maxRetries) {
      const delay = computeBackoffMs(attempt, response.headers.get("retry-after"));
      if (options.debug) {
        process.stderr.write(
          `[debug] HTTP ${response.status}; retry ${attempt + 1}/${maxRetries} after ${delay}ms\n`,
        );
      }
      await sleep(delay);
      continue;
    }
    break;
  }

  return response;
}

export async function executeGraphql<T>(
  query: string,
  variables: Record<string, unknown>,
  options: ExecuteOptions,
): Promise<T> {
  const canRetry = !documentContainsMutation(query);
  const credential = options.credential;
  let refreshed: Credential | undefined;
  let response = await postGraphql(query, variables, credential, options, canRetry);

  if (
    canRetry &&
    response.status === 401 &&
    options.refreshOnUnauthorized !== false &&
    (credential.source === "store" || credential.source === "clientCredentials")
  ) {
    if (options.debug) {
      process.stderr.write("[debug] HTTP 401; attempting credential refresh\n");
    }
    const env = credential.profile
      ? ({ ...process.env, LINEAR_PROFILE: credential.profile } as NodeJS.ProcessEnv)
      : process.env;
    refreshed = await resolveCredential({ forceRefresh: true, env });
    response = await postGraphql(query, variables, refreshed, options, canRetry);
  }

  let body: GraphqlResponse<T>;
  try {
    body = (await response.json()) as GraphqlResponse<T>;
  } catch {
    if (!response.ok) throw new LinearHttpError(response.status, null);
    throw new LinearGraphqlError([{ message: "Response was not valid JSON" }]);
  }

  if (!response.ok) {
    throw new LinearHttpError(response.status, body);
  }

  if (body.errors?.length) {
    throw new LinearGraphqlError(body.errors, body.data);
  }

  if (body.data === undefined || body.data === null) {
    throw new LinearGraphqlError([{ message: "Missing GraphQL data" }], body);
  }

  if (refreshed && options.credential === credential) options.credential = refreshed;
  return body.data;
}
