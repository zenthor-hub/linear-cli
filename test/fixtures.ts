export function mockFetch(
  fn: (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>,
): typeof fetch {
  return Object.assign(fn, { preconnect: () => undefined });
}

const RAW_BODY = "__rawGraphqlBody";

/** A mock response sent verbatim (e.g. a GraphQL `errors` body) instead of `{ data }`. */
export function rawGraphqlBody(body: unknown) {
  return { [RAW_BODY]: body };
}

export async function withMockGraphql<T>(
  responses: unknown[],
  body: (requests: Array<{ query: string; variables: Record<string, unknown> }>) => Promise<T>,
): Promise<T> {
  const originalFetch = globalThis.fetch;
  const originalApiKey = process.env.LINEAR_API_KEY;
  const requests: Array<{ query: string; variables: Record<string, unknown> }> = [];

  process.env.LINEAR_API_KEY = "lin_api_test";
  globalThis.fetch = mockFetch(async (_url, init) => {
    requests.push(
      JSON.parse(String(init?.body)) as { query: string; variables: Record<string, unknown> },
    );
    const response = responses.shift();
    if (response === undefined) {
      return new Response(JSON.stringify({ errors: [{ message: "Unexpected mock request" }] }), {
        status: 500,
        headers: { "content-type": "application/json" },
      });
    }
    const body =
      typeof response === "object" && response !== null && RAW_BODY in response
        ? (response as { [RAW_BODY]: unknown })[RAW_BODY]
        : { data: response };
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });

  try {
    return await body(requests);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalApiKey === undefined) {
      delete process.env.LINEAR_API_KEY;
    } else {
      process.env.LINEAR_API_KEY = originalApiKey;
    }
  }
}

export function teamEstimates(id = "t1", overrides = {}) {
  return {
    team: {
      id,
      issueEstimationType: "linear",
      issueEstimationAllowZero: true,
      issueEstimationExtended: false,
      ...overrides,
    },
  };
}

export const teamNode = { id: "t1", key: "STU", name: "Studio", private: false, archivedAt: null };
export const stateTodo = { id: "s1", name: "Todo", type: "unstarted", position: 1, team: teamNode };
export const stateDone = { id: "s2", name: "Done", type: "completed", position: 2, team: teamNode };
export const userAda = {
  id: "u1",
  name: "Ada",
  email: "ada@example.com",
  active: true,
  admin: false,
  archivedAt: null,
};

export const parentIssue = {
  id: "parent-1",
  identifier: "STU-993",
  title: "Parent issue",
  url: "https://linear.app/mirelo/issue/STU-993/parent-issue",
};

export function issueNode(overrides: Record<string, unknown> = {}) {
  return {
    id: "i1",
    identifier: "STU-123",
    number: 123,
    title: "Old title",
    description: "Old description",
    priority: 3,
    priorityLabel: "Normal",
    url: "https://linear.app/mirelo/issue/STU-123/old-title",
    branchName: "stu-123-old-title",
    previousIdentifiers: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    dueDate: null,
    estimate: null,
    team: { id: teamNode.id, key: teamNode.key, name: teamNode.name },
    state: { id: stateTodo.id, name: stateTodo.name, type: stateTodo.type },
    assignee: null,
    labels: { nodes: [] },
    project: null,
    projectMilestone: null,
    parent: null,
    cycle: null,
    children: { nodes: [] },
    ...overrides,
  };
}

export function issueLookupResponse(issue = issueNode()) {
  return { issues: { nodes: [issue], pageInfo: { hasNextPage: false, endCursor: null } } };
}

export function teamsResponse() {
  return { teams: { nodes: [teamNode], pageInfo: { hasNextPage: false, endCursor: null } } };
}

export function usersResponse() {
  return { users: { nodes: [userAda], pageInfo: { hasNextPage: false, endCursor: null } } };
}

export function statesResponse() {
  return {
    workflowStates: {
      nodes: [stateTodo, stateDone],
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  };
}

export function labelsResponse() {
  return {
    issueLabels: {
      nodes: [
        {
          id: "l1",
          name: "bug",
          color: "#ff0000",
          team: { id: teamNode.id, key: teamNode.key, name: teamNode.name },
        },
      ],
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  };
}

export function projectNode(overrides: Record<string, unknown> = {}) {
  return {
    id: "p1",
    name: "Transcriptor",
    url: "https://linear.app/mirelo/project/transcriptor",
    archivedAt: null,
    description: "Transcription work",
    content: null,
    updatedAt: "2026-03-01T00:00:00.000Z",
    lead: null,
    progress: 0.25,
    teams: teamsResponse().teams,
    priority: 2,
    priorityLabel: "High",
    state: "started",
    status: { id: "ps1", name: "In Progress", type: "started" },
    health: "onTrack",
    startDate: "2026-01-01",
    targetDate: "2026-03-31",
    projectUpdates: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
    ...overrides,
  };
}

export function projectsResponse(nodes: unknown[] = [projectNode()]) {
  return {
    projects: {
      nodes,
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  };
}

export function projectStatusesResponse(
  nodes: unknown[] = [
    { id: "ps1", name: "In Progress", type: "started" },
    { id: "ps2", name: "Paused", type: "paused" },
  ],
) {
  return {
    projectStatuses: {
      nodes,
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  };
}

export function projectUpdateNode(overrides: Record<string, unknown> = {}) {
  return {
    id: "pu1",
    body: "Weekly progress update",
    health: "onTrack",
    url: "https://linear.app/mirelo/project-update/pu1",
    createdAt: "2026-02-01T00:00:00.000Z",
    updatedAt: "2026-02-01T00:00:00.000Z",
    user: { id: userAda.id, name: userAda.name },
    ...overrides,
  };
}

export function projectUpdatesResponse(nodes: unknown[] = [projectUpdateNode()]) {
  return {
    projectUpdates: {
      nodes,
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  };
}

export function cyclesResponse(
  nodes: unknown[] = [
    {
      id: "c1",
      name: "Sprint 1",
      number: 1,
      startsAt: "2026-01-01T00:00:00.000Z",
      endsAt: "2026-01-14T00:00:00.000Z",
      completedAt: null,
      isActive: true,
      isNext: false,
      isPast: false,
      isFuture: false,
      team: teamNode,
    },
  ],
) {
  return {
    cycles: {
      nodes,
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  };
}

export const LEDGER_CONTENT = [
  "Intro paragraph.",
  "",
  "## EST-005 — lock quoted lines",
  "",
  "* **rule:** old five",
  "",
  "## EST-006 — assign reviewer person-only",
  "",
  "* **rule:** old six",
  "",
  "### Notes",
  "",
  "nested detail",
  "",
  "## EST-007 — default margin 0",
  "",
  "* **rule:** seven",
].join("\n");

export function documentNode(overrides: Record<string, unknown> = {}) {
  return {
    id: "b4e2ada1-150d-47b1-ae80-2a83dacf157a",
    slugId: "1d4ba304cb49",
    title: "Rules ledger",
    url: "https://linear.app/mirelo/document/rules-ledger-1d4ba304cb49",
    icon: "Database",
    color: null,
    createdAt: "2026-08-24T18:30:12.026Z",
    updatedAt: "2026-10-19T11:04:47.787Z",
    archivedAt: null,
    trashed: null,
    documentContentId: "dc-1",
    project: null,
    team: { id: teamNode.id, key: teamNode.key, name: teamNode.name },
    creator: { id: "u1", name: "Ada" },
    updatedBy: { id: "u1", name: "Ada" },
    content: LEDGER_CONTENT,
    ...overrides,
  };
}

export function documentResponse(overrides: Record<string, unknown> = {}) {
  return { document: documentNode(overrides) };
}

export function documentNotFound() {
  return rawGraphqlBody({
    errors: [
      {
        message: "Entity not found: Document",
        path: ["document"],
        extensions: { code: "INPUT_ERROR", userError: true },
      },
    ],
  });
}

export function documentCommentNode(overrides: Record<string, unknown> = {}) {
  return {
    id: "c1",
    body: "Is this signed?",
    url: "https://linear.app/mirelo/document/rules-ledger-1d4ba304cb49#comment-c1",
    createdAt: "2026-10-20T09:00:00.000Z",
    updatedAt: "2026-10-20T09:00:00.000Z",
    editedAt: null,
    resolvedAt: null,
    quotedText: null,
    user: { id: "u1", name: "Ada", email: "ada@example.com" },
    resolvingUser: null,
    parent: null,
    ...overrides,
  };
}
