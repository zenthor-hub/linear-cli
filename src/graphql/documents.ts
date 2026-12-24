import type { Connection } from "./paginate.ts";

export const VIEWER_QUERY = /* GraphQL */ `
  query Viewer {
    viewer {
      id
      name
      email
    }
    organization {
      id
      name
      urlKey
    }
  }
`;

export interface ViewerResult {
  viewer: { id: string; name: string; email: string };
  organization: { id: string; name: string; urlKey: string };
}

export interface Webhook {
  id: string;
  url: string;
  enabled: boolean;
  resourceTypes: string[];
  label: string | null;
  team: { id: string; name: string } | null;
  creator: { id: string; name: string } | null;
}

const WEBHOOK_FIELDS = /* GraphQL */ `
  id
  url
  enabled
  resourceTypes
  label
  team {
    id
    name
  }
  creator {
    id
    name
  }
`;

export const WEBHOOKS_QUERY = /* GraphQL */ `
  query Webhooks($after: String) {
    webhooks(first: 250, after: $after) {
      nodes { ${WEBHOOK_FIELDS} }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export interface WebhooksResult {
  webhooks: {
    nodes: Webhook[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

export const WEBHOOK_QUERY = /* GraphQL */ `
  query Webhook($id: String!) {
    webhook(id: $id) { ${WEBHOOK_FIELDS} }
  }
`;

export interface WebhookResult {
  webhook: Webhook | null;
}

export const WEBHOOK_CREATE = /* GraphQL */ `
  mutation WebhookCreate($input: WebhookCreateInput!) {
    webhookCreate(input: $input) {
      success
      webhook { ${WEBHOOK_FIELDS} }
    }
  }
`;

export interface WebhookCreateResult {
  webhookCreate: { success: boolean; webhook: Webhook };
}

export const WEBHOOK_DELETE = /* GraphQL */ `
  mutation WebhookDelete($id: String!) {
    webhookDelete(id: $id) {
      success
    }
  }
`;

export interface WebhookDeleteResult {
  webhookDelete: { success: boolean };
}

export const WEBHOOK_UPDATE = /* GraphQL */ `
  mutation WebhookUpdate($id: String!, $input: WebhookUpdateInput!) {
    webhookUpdate(id: $id, input: $input) {
      success
      webhook { ${WEBHOOK_FIELDS} }
    }
  }
`;

export interface WebhookUpdateResult {
  webhookUpdate: { success: boolean; webhook: Webhook };
}

export const WEBHOOK_ROTATE_SECRET = /* GraphQL */ `
  mutation WebhookRotateSecret($id: String!) {
    webhookRotateSecret(id: $id) {
      success
      secret
    }
  }
`;

export interface WebhookRotateSecretResult {
  webhookRotateSecret: { success: boolean; secret: string };
}

export interface Team {
  id: string;
  key: string;
  name: string;
  private: boolean;
  archivedAt: string | null;
}

export const TEAMS_QUERY = /* GraphQL */ `
  query Teams($after: String, $includeArchived: Boolean) {
    teams(first: 250, after: $after, includeArchived: $includeArchived) {
      nodes {
        id
        key
        name
        private
        archivedAt
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export interface TeamsResult {
  teams: {
    nodes: Team[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

export interface User {
  id: string;
  name: string;
  email: string;
  active: boolean;
  admin: boolean;
  archivedAt: string | null;
}

export const USERS_QUERY = /* GraphQL */ `
  query Users($after: String, $includeArchived: Boolean, $filter: UserFilter) {
    users(first: 250, after: $after, includeArchived: $includeArchived, filter: $filter) {
      nodes {
        id
        name
        email
        active
        admin
        archivedAt
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export interface UsersResult {
  users: {
    nodes: User[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

export interface IssueLabel {
  id: string;
  name: string;
  color: string;
  description?: string | null;
  team: { id: string; key: string; name: string } | null;
}

/** Typed GraphQL input for issueLabelCreate. */
export interface IssueLabelCreateInput {
  name: string;
  color?: string;
  description?: string;
  teamId?: string;
  parentId?: string;
}

export interface WorkflowState {
  id: string;
  name: string;
  type: string;
  position: number;
  team: { id: string; key: string; name: string };
}

export const PROJECT_UPDATE_HEALTH_VALUES = ["onTrack", "atRisk", "offTrack"] as const;
export type ProjectUpdateHealth = (typeof PROJECT_UPDATE_HEALTH_VALUES)[number];

export interface ProjectStatus {
  id: string;
  name: string;
  type: string;
}

export interface ProjectUpdate {
  id: string;
  body: string;
  health: ProjectUpdateHealth;
  url: string;
  createdAt: string;
  updatedAt: string;
  user: { id: string; name: string };
}

export interface ProjectReference {
  id: string;
  name: string;
  url: string;
  archivedAt: string | null;
  state: string;
  status: ProjectStatus;
  lead: { id: string; name: string } | null;
  progress: number;
  priority: number;
  priorityLabel: string;
}

export interface Project extends ProjectReference {
  updatedAt: string;
  content: string | null;
  teams: {
    nodes: Array<{ id: string; key: string; name: string }>;
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
  description: string | null;
  health: ProjectUpdateHealth | null;
  startDate: string | null;
  targetDate: string | null;
  projectUpdates: ProjectUpdatesResult["projectUpdates"];
}

export interface Cycle {
  id: string;
  name: string | null;
  number: number;
  startsAt: string;
  endsAt: string;
  completedAt: string | null;
  isActive: boolean;
  isNext: boolean;
  isPast: boolean;
  isFuture: boolean;
  team: { id: string; key: string; name: string };
}

export interface IssueComment {
  id: string;
  body: string | null;
  url: string;
  createdAt: string;
  updatedAt: string;
  user: { id: string; name: string; email: string } | null;
}

export interface IssueRelation {
  id: string;
  type: string;
  issue: { id: string; identifier: string; title: string };
  relatedIssue: { id: string; identifier: string; title: string };
}

export interface IssueSummary {
  id: string;
  identifier: string;
  number: number;
  title: string;
  description: string | null;
  priority: number;
  priorityLabel: string;
  url: string;
  branchName: string;
  previousIdentifiers: string[];
  createdAt: string;
  updatedAt: string;
  startedTriageAt: string | null;
  triagedAt: string | null;
  snoozedUntilAt: string | null;
  slaStartedAt: string | null;
  slaMediumRiskAt: string | null;
  slaHighRiskAt: string | null;
  slaBreachesAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  canceledAt: string | null;
  archivedAt: string | null;
  autoClosedAt: string | null;
  autoArchivedAt: string | null;
  creator: IssueSummary["assignee"];
  delegate: IssueSummary["assignee"];
  dueDate: string | null;
  estimate: number | null;
  team: { id: string; key: string; name: string };
  state: { id: string; name: string; type: string };
  assignee: { id: string; name: string; email: string } | null;
  labelIds?: string[];
  labels: Connection<{ id: string; name: string; color: string }>;
  project: { id: string; name: string } | null;
  projectMilestone: { id: string; name: string } | null;
  parent: { id: string; identifier: string; title: string; url: string } | null;
  cycle: { id: string; name: string | null; number: number } | null;
  children: Connection<{ id: string; identifier: string; title: string }>;
}

const ISSUE_FIELDS = /* GraphQL */ `
  id
  identifier
  number
  title
  description
  priority
  priorityLabel
  url
  branchName
  previousIdentifiers
  createdAt
  updatedAt
  startedTriageAt
  triagedAt
  snoozedUntilAt
  slaStartedAt
  slaMediumRiskAt
  slaHighRiskAt
  slaBreachesAt
  startedAt
  completedAt
  canceledAt
  archivedAt
  autoClosedAt
  autoArchivedAt
  creator { id name email }
  delegate { id name email }
  dueDate
  estimate
  team { id key name }
  state { id name type }
  assignee { id name email }
  labels(first: 50) { nodes { id name color } pageInfo { hasNextPage endCursor } }
  project { id name }
  projectMilestone { id name }
  parent { id identifier title url }
  cycle { id name number }
  children(first: 50) { nodes { id identifier title } pageInfo { hasNextPage endCursor } }
`;

export const ISSUE_BY_ID_QUERY = /* GraphQL */ `
  query IssueById($id: String!, $checkLabels: Boolean! = false) {
    issue(id: $id) { ${ISSUE_FIELDS} labelIds @include(if: $checkLabels) }
  }
`;

export const ISSUE_LABEL_PAGE_QUERY = /* GraphQL */ `
  query IssueLabelPage($id: String!, $after: String!) {
    issue(id: $id) {
      id
      labelIds
      labels(first: 50, after: $after) {
        nodes {
          id
          name
          color
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

export interface IssueByIdResult {
  issue: IssueSummary | null;
}

export const ISSUE_BY_IDENTIFIER_QUERY = /* GraphQL */ `
  query IssueByIdentifier($teamKey: String!, $number: Float!, $includeArchived: Boolean, $checkLabels: Boolean! = false) {
    issues(
      first: 2
      filter: { team: { key: { eq: $teamKey } }, number: { eq: $number } }
      includeArchived: $includeArchived
    ) {
      nodes { ${ISSUE_FIELDS} labelIds @include(if: $checkLabels) }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export interface IssuesResult {
  issues: Connection<IssueSummary>;
}

export interface DependencyIssue {
  id: string;
  identifier: string;
  title: string;
  state: IssueSummary["state"];
  archivedAt: string | null;
}

export type DependencyConnection = Connection<{ type: string; peer: DependencyIssue }>;

export interface DependencyFields {
  inverseRelations?: DependencyConnection;
  relations?: DependencyConnection;
}

const DEPENDENCY_ISSUE_FIELDS = /* GraphQL */ `
  id identifier title archivedAt state { id name type }
`;

const INCOMING_DEPENDENCIES = /* GraphQL */ `
  nodes { type peer: issue { ${DEPENDENCY_ISSUE_FIELDS} } }
  pageInfo { hasNextPage endCursor }
`;

const OUTGOING_DEPENDENCIES = /* GraphQL */ `
  nodes { type peer: relatedIssue { ${DEPENDENCY_ISSUE_FIELDS} } }
  pageInfo { hasNextPage endCursor }
`;

export const ISSUE_DEPENDENCY_PAGE_QUERY = /* GraphQL */ `
  query IssueDependencyPage($id: String!, $after: String!, $incoming: Boolean!) {
    issue(id: $id) {
      inverseRelations(first: 50, after: $after) @include(if: $incoming) { ${INCOMING_DEPENDENCIES} }
      relations(first: 50, after: $after) @skip(if: $incoming) { ${OUTGOING_DEPENDENCIES} }
    }
  }
`;

const ISSUE_SEARCH_FIELDS = /* GraphQL */ `
  ${ISSUE_FIELDS}
  inverseRelations(first: 10) @include(if: $incoming) { ${INCOMING_DEPENDENCIES} }
  relations(first: 10) @include(if: $outgoing) { ${OUTGOING_DEPENDENCIES} }
`;

export const ISSUES_QUERY = /* GraphQL */ `
  query Issues(
    $first: Int!
    $after: String
    $filter: IssueFilter
    $includeArchived: Boolean
    $incoming: Boolean!
    $outgoing: Boolean!
  ) {
    issues(first: $first, after: $after, filter: $filter, includeArchived: $includeArchived) {
      nodes { ${ISSUE_SEARCH_FIELDS} }
      edges { cursor }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const SEARCH_ISSUES_QUERY = /* GraphQL */ `
  query SearchIssues(
    $term: String!
    $first: Int!
    $after: String
    $filter: IssueFilter
    $includeArchived: Boolean
    $teamId: String
    $includeComments: Boolean
    $incoming: Boolean!
    $outgoing: Boolean!
  ) {
    searchIssues(
      first: $first
      after: $after
      term: $term
      filter: $filter
      includeArchived: $includeArchived
      teamId: $teamId
      includeComments: $includeComments
    ) {
      nodes { ${ISSUE_SEARCH_FIELDS} }
      edges { cursor }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export interface IssueSearchConnection extends Connection<IssueSummary & DependencyFields> {
  edges: { cursor: string }[];
}

export interface SearchIssuesResult {
  searchIssues: IssueSearchConnection;
}

export const ISSUE_UPDATE = /* GraphQL */ `
  mutation IssueUpdate($id: String!, $input: IssueUpdateInput!) {
    issueUpdate(id: $id, input: $input) {
      success
      issue { ${ISSUE_FIELDS} }
    }
  }
`;

export interface IssueUpdateResult {
  issueUpdate: { success: boolean; issue: IssueSummary };
}

export const BATCH_EXISTING_ISSUES_QUERY = /* GraphQL */ `
  query BatchExistingIssues($ids: [ID!]!) {
    issues(first: 50, includeArchived: true, filter: { id: { in: $ids } }) {
      nodes {
        id
        identifier
      }
    }
  }
`;

export interface BatchExistingIssuesResult {
  issues: { nodes: { id: string; identifier: string }[] };
}

export const TEAM_ESTIMATES = /* GraphQL */ `
  query TeamEstimates($id: String!) {
    team(id: $id) {
      id
      issueEstimationType
      issueEstimationAllowZero
      issueEstimationExtended
    }
  }
`;

export const ISSUE_BATCH_CREATE = /* GraphQL */ `
  mutation IssueBatchCreate($input: IssueBatchCreateInput!) {
    issueBatchCreate(input: $input) {
      success
      issues {
        estimate
        id
        identifier
        title
        url
      }
    }
  }
`;

export interface IssueBatchCreateResult {
  issueBatchCreate: {
    success: boolean;
    issues: Pick<IssueSummary, "id" | "identifier" | "title" | "url" | "estimate">[];
  };
}

export const BATCH_UPDATE_LABELS = /* GraphQL */ `
  query BatchUpdateLabels($after: String, $filter: IssueLabelFilter!) {
    issueLabels(first: 250, after: $after, filter: $filter) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        name
        team {
          id
        }
        isGroup
        groupType
        parent {
          id
        }
        inheritedFrom {
          id
        }
      }
    }
  }
`;

const BATCH_UPDATE_FIELDS = /* GraphQL */ `
  id
  labelIds
  identifier
  updatedAt
  archivedAt
  trashed
  team { id key }
  assignee { id }
  cycle { id }
  priority
  dueDate
  estimate
`;

export const BATCH_UPDATE_TARGETS = /* GraphQL */ `
  query BatchUpdateTargets($targets: [IssueFilter!]!) {
    viewer { id }
    organization { id urlKey }
    issues(first: 50, filter: { or: $targets }) {
      pageInfo { hasNextPage }
      nodes { ${BATCH_UPDATE_FIELDS} }
    }
  }
`;

export const ISSUE_BATCH_UPDATE = /* GraphQL */ `
  mutation IssueBatchUpdate($ids: [UUID!]!, $input: IssueUpdateInput!) {
    issueBatchUpdate(ids: $ids, input: $input) {
      success
      issues { ${BATCH_UPDATE_FIELDS} }
    }
  }
`;

export const ISSUE_CREATE = /* GraphQL */ `
  mutation IssueCreate($input: IssueCreateInput!) {
    issueCreate(input: $input) {
      success
      issue { ${ISSUE_FIELDS} }
    }
  }
`;

export interface IssueCreateResult {
  issueCreate: { success: boolean; issue: IssueSummary };
}

export const ISSUE_BY_BRANCH_QUERY = /* GraphQL */ `
  query IssueByBranch($branchName: String!) {
    issueVcsBranchSearch(branchName: $branchName) {
      id
      identifier
      archivedAt
      trashed
    }
  }
`;

export interface IssueByBranchResult {
  issueVcsBranchSearch: {
    id: string;
    identifier: string;
    archivedAt: string | null;
    trashed: boolean | null;
  } | null;
}

export const ISSUE_ATTACHMENTS_QUERY = /* GraphQL */ `
  query IssueAttachments($id: String!, $after: String) {
    issue(id: $id) {
      id
      attachments(first: 50, after: $after, includeArchived: false) {
        nodes {
          id
          createdAt
          sourceType
          url
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

export interface IssueAttachmentsResult {
  issue: {
    id: string;
    attachments: {
      nodes: Array<{ id: string; createdAt: string; sourceType: string | null; url: string }>;
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  } | null;
}

export const ISSUES_BY_PR_QUERY = /* GraphQL */ `
  query IssuesByPr($url: String!, $first: Int!, $after: String) {
    attachmentsForURL(url: $url, first: $first, after: $after, includeArchived: false) {
      nodes {
        attachmentId: id
        issue {
          id
          identifier
          title
          team {
            key
          }
          state {
            name
          }
          archivedAt
          trashed
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export const ISSUE_ARCHIVE = /* GraphQL */ `
  mutation IssueArchive($id: String!, $trash: Boolean) {
    issueArchive(id: $id, trash: $trash) {
      success
      entity {
        id
        identifier
        title
        url
      }
    }
  }
`;

export interface IssueArchiveResult {
  issueArchive: {
    success: boolean;
    entity: { id: string; identifier: string; title: string; url: string } | null;
  };
}

export const ISSUE_UNARCHIVE = /* GraphQL */ `
  mutation IssueUnarchive($id: String!) {
    issueUnarchive(id: $id) {
      success
      entity {
        id
        identifier
        title
        url
      }
    }
  }
`;

export interface IssueUnarchiveResult {
  issueUnarchive: {
    success: boolean;
    entity: { id: string; identifier: string; title: string; url: string } | null;
  };
}

export const LINK_GITHUB_PR = /* GraphQL */ `
  mutation LinkGitHubPR($issueId: String!, $url: String!) {
    link: attachmentLinkGitHubPR(issueId: $issueId, url: $url, linkKind: links) {
      success
      attachment {
        id
        issue {
          id
        }
      }
    }
  }
`;
export const LINK_URL = /* GraphQL */ `
  mutation LinkURL($issueId: String!, $url: String!) {
    link: attachmentLinkURL(issueId: $issueId, url: $url) {
      success
      attachment {
        id
        issue {
          id
        }
      }
    }
  }
`;

const THREAD_TARGET = /* GraphQL */ `id issueId parentId resolvedAt archivedAt`;
export interface ThreadTarget {
  id: string;
  issueId: string | null;
  parentId: string | null;
  resolvedAt: string | null;
  archivedAt: string | null;
}

export const ISSUE_THREAD_TARGET = /* GraphQL */ `
  query IssueThreadTarget($id: String!) {
    comment(id: $id) { ${THREAD_TARGET} }
  }
`;
export const RESOLVE_THREAD = /* GraphQL */ `
  mutation ResolveThread($id: String!) {
    result: commentResolve(id: $id) {
      success
      comment { ${THREAD_TARGET} }
    }
  }
`;
export const REOPEN_THREAD = /* GraphQL */ `
  mutation ReopenThread($id: String!) {
    result: commentUnresolve(id: $id) {
      success
      comment { ${THREAD_TARGET} }
    }
  }
`;

const THREAD_FIELDS = /* GraphQL */ `
  ${THREAD_TARGET}
  body url createdAt updatedAt user { id name email }
`;
export type ThreadComment = IssueComment & ThreadTarget;
export type ThreadRoot = ThreadComment & { children: Connection<ThreadComment> };

export const ISSUE_THREADS_QUERY = /* GraphQL */ `
  query IssueThreads($id: String!, $after: String, $first: Int!, $replyFirst: Int!) {
    issue(id: $id) {
      id
      comments(first: $first, after: $after, filter: {parent: {null: true}}) {
        nodes {
          ${THREAD_FIELDS}
          children(first: $replyFirst) {
            nodes { ${THREAD_FIELDS} }
            pageInfo { hasNextPage endCursor }
          }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
`;
export const THREAD_REPLIES_QUERY = /* GraphQL */ `
  query ThreadReplies($id: String!, $after: String, $first: Int!) {
    comment(id: $id) {
      ${THREAD_TARGET}
      children(first: $first, after: $after) {
        nodes { ${THREAD_FIELDS} }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
`;

export const ISSUE_HISTORY_QUERY = /* GraphQL */ `
  query IssueHistory($id: String!, $after: String, $first: Int!) {
    issue(id: $id) {
      id
      history(first: $first, after: $after) {
        nodes {
          id
          createdAt
          actor {
            name
          }
          fromState {
            name
          }
          toState {
            name
          }
          fromAssignee {
            name
          }
          toAssignee {
            name
          }
          fromProject {
            name
          }
          toProject {
            name
          }
          fromCycle {
            id
            number
            name
          }
          toCycle {
            id
            number
            name
          }
          fromTeam {
            id
            key
            name
          }
          toTeam {
            id
            key
            name
          }
          fromEstimate
          toEstimate
          fromProjectMilestone {
            id
            name
          }
          toProjectMilestone {
            id
            name
          }
          fromTitle
          toTitle
          fromParent {
            id
            identifier
          }
          toParent {
            id
            identifier
          }
          fromPriority
          toPriority
          fromDueDate
          toDueDate
          addedLabels {
            name
          }
          removedLabels {
            name
          }
          updatedDescription
          archived
          trashed
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;
type Named = { name: string };
export interface HistoryEntry {
  id: string;
  createdAt: string;
  actor: Named | null;
  fromState: Named | null;
  toState: Named | null;
  fromAssignee: Named | null;
  toAssignee: Named | null;
  fromProject: Named | null;
  toProject: Named | null;
  fromCycle: { id: string; number: number; name: string | null } | null;
  toCycle: { id: string; number: number; name: string | null } | null;
  fromTeam: { id: string; key: string; name: string } | null;
  toTeam: { id: string; key: string; name: string } | null;
  fromEstimate: number | null;
  toEstimate: number | null;
  fromProjectMilestone: { id: string; name: string } | null;
  toProjectMilestone: { id: string; name: string } | null;
  fromTitle: string | null;
  toTitle: string | null;
  fromParent: { id: string; identifier: string } | null;
  toParent: { id: string; identifier: string } | null;
  fromPriority: number | null;
  toPriority: number | null;
  fromDueDate: string | null;
  toDueDate: string | null;
  addedLabels: Named[] | null;
  removedLabels: Named[] | null;
  updatedDescription: boolean | null;
  archived: boolean | null;
  trashed: boolean | null;
}

export const COMMENT_EDIT_TARGET = /* GraphQL */ `
  query CommentEditTarget($id: String!) {
    viewer {
      id
    }
    organization {
      id
    }
    comment(id: $id) {
      id
      issueId
      issue {
        id
        identifier
        archivedAt
        trashed
      }
      user {
        id
      }
      botActor {
        id
      }
      externalUser {
        id
      }
      externalThread {
        id
      }
      syncedWith {
        id
      }
      archivedAt
      updatedAt
      editedAt
      body
    }
  }
`;

export const COMMENT_UPDATE = /* GraphQL */ `
  mutation CommentUpdate($id: String!, $input: CommentUpdateInput!) {
    commentUpdate(id: $id, input: $input) {
      success
      comment {
        id
      }
    }
  }
`;

export const COMMENT_CREATE = /* GraphQL */ `
  mutation CommentCreate($input: CommentCreateInput!) {
    commentCreate(input: $input) {
      success
      comment {
        id
        body
        url
        createdAt
        updatedAt
        user {
          id
          name
          email
        }
        issue {
          id
          identifier
          title
        }
      }
    }
  }
`;

export interface CommentCreateResult {
  commentCreate: {
    success: boolean;
    comment: {
      id: string;
      body: string | null;
      url: string;
      createdAt: string;
      updatedAt: string;
      user: { id: string; name: string; email: string } | null;
      issue: { id: string; identifier: string; title: string };
    };
  };
}

export const ISSUE_COMMENTS_QUERY = /* GraphQL */ `
  query IssueComments($id: String!, $after: String) {
    issue(id: $id) {
      id
      identifier
      comments(first: 50, after: $after) {
        nodes {
          id
          body
          url
          createdAt
          updatedAt
          user {
            id
            name
            email
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

export interface IssueCommentsResult {
  issue: {
    id: string;
    identifier: string;
    comments: {
      nodes: IssueComment[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  } | null;
}

const ISSUE_RELATION_NODE_FIELDS = /* GraphQL */ `
  id
  type
  issue {
    id
    identifier
    title
  }
  relatedIssue {
    id
    identifier
    title
  }
`;

export const ISSUE_OUTGOING_RELATIONS_QUERY = /* GraphQL */ `
  query IssueOutgoingRelations($id: String!, $after: String) {
    issue(id: $id) {
      id
      identifier
      relations(first: 50, after: $after) {
        nodes { ${ISSUE_RELATION_NODE_FIELDS} }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

export const ISSUE_INCOMING_RELATIONS_QUERY = /* GraphQL */ `
  query IssueIncomingRelations($id: String!, $after: String) {
    issue(id: $id) {
      id
      identifier
      inverseRelations(first: 50, after: $after) {
        nodes { ${ISSUE_RELATION_NODE_FIELDS} }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

export interface IssueOutgoingRelationsResult {
  issue: {
    id: string;
    identifier: string;
    relations: {
      nodes: IssueRelation[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  } | null;
}

export interface IssueIncomingRelationsResult {
  issue: {
    id: string;
    identifier: string;
    inverseRelations: {
      nodes: IssueRelation[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  } | null;
}

export const ISSUE_RELATION_CREATE = /* GraphQL */ `
  mutation IssueRelationCreate($input: IssueRelationCreateInput!) {
    issueRelationCreate(input: $input) {
      success
      issueRelation {
        id
        type
        issue {
          id
          identifier
          title
        }
        relatedIssue {
          id
          identifier
          title
        }
      }
    }
  }
`;

export interface IssueRelationCreateResult {
  issueRelationCreate: { success: boolean; issueRelation: IssueRelation };
}

export const ISSUE_RELATION_DELETE = /* GraphQL */ `
  mutation IssueRelationDelete($id: String!) {
    issueRelationDelete(id: $id) {
      success
    }
  }
`;

export interface IssueRelationDeleteResult {
  issueRelationDelete: { success: boolean };
}

export const WORKFLOW_STATES_QUERY = /* GraphQL */ `
  query WorkflowStates($after: String, $filter: WorkflowStateFilter) {
    workflowStates(first: 250, after: $after, filter: $filter) {
      nodes {
        id
        name
        type
        position
        team {
          id
          key
          name
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export interface WorkflowStatesResult {
  workflowStates: {
    nodes: WorkflowState[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

const PROJECT_UPDATE_FIELDS = /* GraphQL */ `
  id
  body
  health
  url
  createdAt
  updatedAt
  user {
    id
    name
  }
`;

const PROJECT_REFERENCE_FIELDS = /* GraphQL */ `
  id
  name
  url
  archivedAt
  priority
  priorityLabel
  lead { id name }
  progress
  state
  status {
    id
    name
    type
  }
`;

const PROJECT_FIELDS = /* GraphQL */ `
  ${PROJECT_REFERENCE_FIELDS}
  updatedAt
  content
  teams(first: 250) {
    nodes { id key name }
    pageInfo { hasNextPage endCursor }
  }
  description
  health
  startDate
  targetDate
  projectUpdates(first: 5, orderBy: updatedAt) {
    nodes { ${PROJECT_UPDATE_FIELDS} }
    pageInfo { hasNextPage endCursor }
  }
`;

type DateResolution = "month" | "quarter" | "halfYear" | "year" | null;

export interface ListedProject extends ProjectReference {
  health: ProjectUpdateHealth | null;
  healthUpdatedAt: string | null;
  startDate: string | null;
  startDateResolution: DateResolution;
  targetDate: string | null;
  targetDateResolution: DateResolution;
}

const CUSTOM_VIEW_FIELDS = /* GraphQL */ `
  id name modelName description shared team { id key } owner { id name }
`;

export const VIEW_LIST_QUERY = /* GraphQL */ `
  query ViewList($first: Int!, $after: String, $filter: CustomViewFilter) {
    customViews(first: $first, after: $after, filter: $filter) {
      nodes { ${CUSTOM_VIEW_FIELDS} }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const VIEW_GET_QUERY = /* GraphQL */ `
  query ViewGet($id: String!) {
    customView(id: $id) { ${CUSTOM_VIEW_FIELDS} }
  }
`;

export const VIEW_ISSUES_QUERY = /* GraphQL */ `
  query ViewIssues($id: String!, $first: Int!, $after: String) {
    customView(id: $id) {
      id
      modelName
      issues(first: $first, after: $after) {
        nodes {
          id
          identifier
          title
          url
          state {
            name
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

export const VIEW_PROJECTS_QUERY = /* GraphQL */ `
  query ViewProjects($id: String!, $first: Int!, $after: String) {
    customView(id: $id) {
      id
      modelName
      projects(first: $first, after: $after) {
        nodes {
          id
          name
          url
          status {
            name
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

const LISTED_PROJECT_FIELDS = /* GraphQL */ `
  ${PROJECT_REFERENCE_FIELDS}
  health
  healthUpdatedAt
  startDate
  startDateResolution
  targetDate
  targetDateResolution
`;

const INITIATIVE_FIELDS = /* GraphQL */ `
  id
  name
  status
  owner { id name }
  priority
  health
  healthUpdatedAt
  targetDate
  targetDateResolution
  url
`;

export const INITIATIVE_LIST_QUERY = /* GraphQL */ `
  query InitiativeList($first: Int!, $after: String, $filter: InitiativeFilter) {
    initiatives(first: $first, after: $after, filter: $filter) {
      nodes { ${INITIATIVE_FIELDS} }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const INITIATIVE_GET_QUERY = /* GraphQL */ `
  query InitiativeGet($id: String!) {
    initiative(id: $id) { ${INITIATIVE_FIELDS} }
  }
`;

export const INITIATIVE_PROJECTS_QUERY = /* GraphQL */ `
  query InitiativeProjects($id: String!, $first: Int!, $after: String, $includeSubInitiatives: Boolean!) {
    initiative(id: $id) {
      id
      projects(first: $first, after: $after, includeSubInitiatives: $includeSubInitiatives) {
        nodes { ${LISTED_PROJECT_FIELDS} }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
`;

export const PROJECT_LIST_QUERY = /* GraphQL */ `
  query ProjectList($first: Int!, $after: String, $filter: ProjectFilter, $includeArchived: Boolean) {
    projects(first: $first, after: $after, filter: $filter, includeArchived: $includeArchived) {
      nodes {
        ${LISTED_PROJECT_FIELDS}
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export const PROJECTS_QUERY = /* GraphQL */ `
  query Projects($after: String, $filter: ProjectFilter, $includeArchived: Boolean) {
    projects(first: 50, after: $after, filter: $filter, includeArchived: $includeArchived) {
      nodes { ${PROJECT_REFERENCE_FIELDS} }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export interface ProjectsResult {
  projects: {
    nodes: Project[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

export const PROJECTS_DETAIL_QUERY = /* GraphQL */ `
  query ProjectsDetail($after: String, $filter: ProjectFilter, $includeArchived: Boolean) {
    projects(first: 2, after: $after, filter: $filter, includeArchived: $includeArchived) {
      nodes { ${PROJECT_FIELDS} }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export interface ProjectReferencesResult {
  projects: {
    nodes: ProjectReference[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

export const PROJECT_BY_ID_QUERY = /* GraphQL */ `
  query ProjectById($id: String!) {
    project(id: $id) { ${PROJECT_FIELDS} }
  }
`;

export interface ProjectByIdResult {
  project: Project | null;
}

export const PROJECT_REFERENCE_BY_ID_QUERY = /* GraphQL */ `
  query ProjectReferenceById($id: String!) {
    project(id: $id) { ${PROJECT_REFERENCE_FIELDS} }
  }
`;

export interface ProjectReferenceByIdResult {
  project: ProjectReference | null;
}

export const PROJECT_STATUSES_QUERY = /* GraphQL */ `
  query ProjectStatuses($after: String, $includeArchived: Boolean) {
    projectStatuses(first: 250, after: $after, includeArchived: $includeArchived) {
      nodes {
        id
        name
        type
        archivedAt
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export type ListedProjectStatus = ProjectStatus & { archivedAt: string | null };

export interface ProjectStatusesResult {
  projectStatuses: {
    nodes: ListedProjectStatus[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

export interface ProjectMilestone {
  id: string;
  name: string;
  description: string | null;
  targetDate: string | null;
  status: string;
  progress: number;
  sortOrder: number;
  archivedAt: string | null;
}

const MILESTONE_FIELDS = /* GraphQL */ `
  id
  name
  description
  targetDate
  status
  progress
  sortOrder
  archivedAt
`;

export const PROJECT_MILESTONES_QUERY = /* GraphQL */ `
  query ProjectMilestones($projectId: String!, $after: String, $includeArchived: Boolean) {
    project(id: $projectId) {
      projectMilestones(first: 50, after: $after, includeArchived: $includeArchived) {
        nodes { ${MILESTONE_FIELDS} }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
`;

export interface ProjectMilestonesResult {
  project: {
    projectMilestones: {
      nodes: ProjectMilestone[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  };
}

export const PROJECT_MILESTONE_CREATE = /* GraphQL */ `
  mutation ProjectMilestoneCreate($input: ProjectMilestoneCreateInput!) {
    projectMilestoneCreate(input: $input) {
      success
      projectMilestone { ${MILESTONE_FIELDS} }
    }
  }
`;

export const PROJECT_MILESTONE_UPDATE = /* GraphQL */ `
  mutation ProjectMilestoneUpdate($id: String!, $input: ProjectMilestoneUpdateInput!) {
    projectMilestoneUpdate(id: $id, input: $input) {
      success
      projectMilestone { ${MILESTONE_FIELDS} }
    }
  }
`;

export interface ProjectMilestonePayload {
  success: boolean;
  projectMilestone: ProjectMilestone | null;
}

export const PROJECT_CREATE = /* GraphQL */ `
  mutation ProjectCreate($input: ProjectCreateInput!) {
    projectCreate(input: $input) {
      success
      project { ${PROJECT_FIELDS} }
    }
  }
`;

export interface ProjectCreateResult {
  projectCreate: { success: boolean; project: Project | null };
}

export const PROJECT_UPDATE = /* GraphQL */ `
  mutation ProjectUpdate($id: String!, $input: ProjectUpdateInput!) {
    projectUpdate(id: $id, input: $input) {
      success
      project { ${PROJECT_FIELDS} }
    }
  }
`;

export interface ProjectUpdateResult {
  projectUpdate: { success: boolean; project: Project | null };
}

export const PROJECT_UPDATE_CREATE = /* GraphQL */ `
  mutation ProjectUpdateCreate($input: ProjectUpdateCreateInput!) {
    projectUpdateCreate(input: $input) {
      success
      projectUpdate { ${PROJECT_UPDATE_FIELDS} }
    }
  }
`;

export interface ProjectUpdateCreateResult {
  projectUpdateCreate: { success: boolean; projectUpdate: ProjectUpdate };
}

export const PROJECT_UPDATES_QUERY = /* GraphQL */ `
  query ProjectUpdates($after: String, $filter: ProjectUpdateFilter, $includeArchived: Boolean) {
    projectUpdates(
      first: 50
      after: $after
      filter: $filter
      includeArchived: $includeArchived
      orderBy: updatedAt
    ) {
      nodes { ${PROJECT_UPDATE_FIELDS} }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export interface ProjectUpdatesResult {
  projectUpdates: {
    nodes: ProjectUpdate[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

interface DependencyEndpoint {
  id: string;
  name: string;
  archivedAt: string | null;
}

export interface ProjectRelation {
  id: string;
  type: string;
  archivedAt: string | null;
  anchorType: string;
  relatedAnchorType: string;
  project: DependencyEndpoint & { url: string };
  relatedProject: DependencyEndpoint & { url: string };
  projectMilestone: DependencyEndpoint | null;
  relatedProjectMilestone: DependencyEndpoint | null;
}

const PROJECT_RELATION_FIELDS = /* GraphQL */ `
  nodes {
    id type archivedAt anchorType relatedAnchorType
    project { id name url archivedAt }
    relatedProject { id name url archivedAt }
    projectMilestone { id name archivedAt }
    relatedProjectMilestone { id name archivedAt }
  }
  pageInfo { hasNextPage endCursor }
`;

export const PROJECT_INCOMING_QUERY = /* GraphQL */ `
  query ProjectIncoming($id: String!, $first: Int!, $after: String, $includeArchived: Boolean!) {
    project(id: $id) {
      id
      archivedAt
      dependencies: inverseRelations(first: $first, after: $after, includeArchived: $includeArchived) {
        ${PROJECT_RELATION_FIELDS}
      }
    }
  }
`;

export const PROJECT_OUTGOING_QUERY = /* GraphQL */ `
  query ProjectOutgoing($id: String!, $first: Int!, $after: String, $includeArchived: Boolean!) {
    project(id: $id) {
      id
      archivedAt
      dependencies: relations(first: $first, after: $after, includeArchived: $includeArchived) {
        ${PROJECT_RELATION_FIELDS}
      }
    }
  }
`;

const CYCLE_FIELDS = /* GraphQL */ `
  id
  name
  number
  startsAt
  endsAt
  completedAt
  isActive
  isNext
  isPast
  isFuture
  team {
    id
    key
    name
  }
`;

export const CYCLES_QUERY = /* GraphQL */ `
  query Cycles($after: String, $filter: CycleFilter, $includeArchived: Boolean) {
    cycles(first: 50, after: $after, filter: $filter, includeArchived: $includeArchived) {
      nodes { ${CYCLE_FIELDS} }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export interface CyclesResult {
  cycles: {
    nodes: Cycle[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

const CYCLE_DETAILS = /* GraphQL */ `
  ${CYCLE_FIELDS}
  description
  progress
`;

export const CYCLE_GET_QUERY = /* GraphQL */ `
  query CycleGet($id: String!) {
    cycle(id: $id) { ${CYCLE_DETAILS} }
  }
`;

export const CYCLE_REPORT_QUERY = /* GraphQL */ `
  query CycleReport($id: String!) {
    cycle(id: $id) {
      ${CYCLE_DETAILS}
      scopeHistory
      completedScopeHistory
      inProgressScopeHistory
      issueCountHistory
      completedIssueCountHistory
    }
  }
`;

export const CYCLE_UNFINISHED_QUERY = /* GraphQL */ `
  query CycleUnfinished($id: String!, $first: Int!, $after: String) {
    cycle(id: $id) {
      id
      team {
        id
      }
      completedAt
      uncompletedIssuesUponClose(first: $first, after: $after, includeArchived: true) {
        nodes {
          id
          identifier
          title
          url
          archivedAt
          state {
            id
            name
            type
          }
          cycle {
            id
            number
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  }
`;

export const ISSUE_LABELS_QUERY = /* GraphQL */ `
  query IssueLabels($after: String, $filter: IssueLabelFilter) {
    issueLabels(first: 250, after: $after, filter: $filter) {
      nodes {
        id
        name
        color
        description
        team {
          id
          key
          name
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export interface IssueLabelsResult {
  issueLabels: {
    nodes: IssueLabel[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

export const ISSUE_LABEL_CREATE = /* GraphQL */ `
  mutation IssueLabelCreate($input: IssueLabelCreateInput!, $replaceTeamLabels: Boolean) {
    issueLabelCreate(input: $input, replaceTeamLabels: $replaceTeamLabels) {
      success
      issueLabel {
        id
        name
        color
        description
        team {
          id
          key
          name
        }
      }
    }
  }
`;

export interface IssueLabelCreateResult {
  issueLabelCreate: {
    success: boolean;
    issueLabel: IssueLabel;
  };
}

export interface NotificationActor {
  id: string;
  name: string;
}

export interface Notification {
  id: string;
  type: string;
  category: string;
  title: string | null;
  subtitle: string | null;
  url: string | null;
  inboxUrl: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  readAt: string | null;
  snoozedUntilAt: string | null;
  actor: NotificationActor | null;
  issue?: { id: string; identifier: string; title: string } | null;
  project?: { id: string; name: string } | null;
  initiative?: { id: string; name: string } | null;
  documentId?: string | null;
  pullRequestId?: string;
  pullRequest?: { id: string; title: string; number: number; url: string } | null;
  comment?: { id: string; body: string } | null;
}

export interface NotificationSubscription {
  id: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  active: boolean;
  notificationSubscriptionTypes: string[];
  contextViewType: string | null;
  userContextViewType: string | null;
  subscriber: { id: string; name: string; email: string };
  team: { id: string; key: string; name: string } | null;
  project: { id: string; name: string } | null;
  cycle: { id: string; name: string | null; number: number } | null;
  label: { id: string; name: string } | null;
  initiative: { id: string; name: string } | null;
  customer: { id: string; name: string } | null;
  customView: { id: string; name: string } | null;
  user: { id: string; name: string; email: string } | null;
}

const NOTIFICATION_CORE_FIELDS = /* GraphQL */ `
  id
  type
  category
  createdAt
  updatedAt
  archivedAt
  readAt
  snoozedUntilAt
  actor {
    id
    name
  }
  ... on IssueNotification {
    issue {
      id
      identifier
      title
    }
  }
  ... on ProjectNotification {
    project {
      id
      name
    }
  }
  ... on InitiativeNotification {
    initiative {
      id
      name
    }
  }
  ... on DocumentNotification {
    documentId
  }
  ... on IssueNotification {
    comment {
      id
      body
    }
  }
  ... on ProjectNotification {
    comment {
      id
      body
    }
  }
`;

const NOTIFICATION_FIELDS = /* GraphQL */ `
  ${NOTIFICATION_CORE_FIELDS}
  ... on PullRequestNotification {
    pullRequestId
  }
`;

const RICH_NOTIFICATION_FIELDS = /* GraphQL */ `
  ${NOTIFICATION_CORE_FIELDS}
  title
  subtitle
  url
  inboxUrl
  ... on PullRequestNotification {
    pullRequest {
      id
      title
      number
      url
    }
  }
`;

const NOTIFICATION_SUBSCRIPTION_FIELDS = /* GraphQL */ `
  id
  createdAt
  updatedAt
  archivedAt
  active
  contextViewType
  userContextViewType
  subscriber {
    id
    name
    email
  }
  team {
    id
    key
    name
  }
  project {
    id
    name
  }
  cycle {
    id
    name
    number
  }
  label {
    id
    name
  }
  initiative {
    id
    name
  }
  customer {
    id
    name
  }
  customView {
    id
    name
  }
  user {
    id
    name
    email
  }
  ... on TeamNotificationSubscription {
    notificationSubscriptionTypes
  }
  ... on ProjectNotificationSubscription {
    notificationSubscriptionTypes
  }
  ... on CycleNotificationSubscription {
    notificationSubscriptionTypes
  }
  ... on LabelNotificationSubscription {
    notificationSubscriptionTypes
  }
  ... on InitiativeNotificationSubscription {
    notificationSubscriptionTypes
  }
  ... on CustomerNotificationSubscription {
    notificationSubscriptionTypes
  }
  ... on CustomViewNotificationSubscription {
    notificationSubscriptionTypes
  }
  ... on UserNotificationSubscription {
    notificationSubscriptionTypes
  }
`;

export const NOTIFICATIONS_QUERY = /* GraphQL */ `
  query Notifications(
    $after: String
    $filter: NotificationFilter
    $includeArchived: Boolean
    $orderBy: PaginationOrderBy
  ) {
    notifications(
      first: 50
      after: $after
      filter: $filter
      includeArchived: $includeArchived
      orderBy: $orderBy
    ) {
      nodes { ${RICH_NOTIFICATION_FIELDS} }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export const NOTIFICATIONS_COMPAT_QUERY = /* GraphQL */ `
  query CompatibleNotifications(
    $after: String
    $filter: NotificationFilter
    $includeArchived: Boolean
    $orderBy: PaginationOrderBy
  ) {
    notifications(
      first: 50
      after: $after
      filter: $filter
      includeArchived: $includeArchived
      orderBy: $orderBy
    ) {
      nodes { ${NOTIFICATION_FIELDS} }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export interface NotificationsResult {
  notifications: {
    nodes: Notification[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

export const NOTIFICATION_QUERY = /* GraphQL */ `
  query Notification($id: String!) {
    notification(id: $id) { ${RICH_NOTIFICATION_FIELDS} }
  }
`;

export const NOTIFICATION_COMPAT_QUERY = /* GraphQL */ `
  query CompatibleNotification($id: String!) {
    notification(id: $id) { ${NOTIFICATION_FIELDS} }
  }
`;

export interface NotificationResult {
  notification: Notification | null;
}

export const NOTIFICATIONS_UNREAD_COUNT_QUERY = /* GraphQL */ `
  query NotificationsUnreadCount {
    notificationsUnreadCount
  }
`;

export interface NotificationsUnreadCountResult {
  notificationsUnreadCount: number;
}

export const NOTIFICATION_SUBSCRIPTIONS_QUERY = /* GraphQL */ `
  query NotificationSubscriptions(
    $after: String
    $includeArchived: Boolean
    $orderBy: PaginationOrderBy
  ) {
    notificationSubscriptions(
      first: 50
      after: $after
      includeArchived: $includeArchived
      orderBy: $orderBy
    ) {
      nodes { ${NOTIFICATION_SUBSCRIPTION_FIELDS} }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

export interface NotificationSubscriptionsResult {
  notificationSubscriptions: {
    nodes: NotificationSubscription[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

export const NOTIFICATION_SUBSCRIPTION_QUERY = /* GraphQL */ `
  query NotificationSubscription($id: String!) {
    notificationSubscription(id: $id) { ${NOTIFICATION_SUBSCRIPTION_FIELDS} }
  }
`;

export interface NotificationSubscriptionResult {
  notificationSubscription: NotificationSubscription | null;
}

export const NOTIFICATION_UPDATE = /* GraphQL */ `
  mutation NotificationUpdate($id: String!, $input: NotificationUpdateInput!) {
    notificationUpdate(id: $id, input: $input) {
      success
      notification { ${NOTIFICATION_FIELDS} }
    }
  }
`;

export interface NotificationUpdateResult {
  notificationUpdate: {
    success: boolean;
    notification: Notification;
  };
}

export const NOTIFICATION_MARK_READ_ALL = /* GraphQL */ `
  mutation NotificationMarkReadAll($input: NotificationEntityInput!, $readAt: DateTime!) {
    notificationMarkReadAll(input: $input, readAt: $readAt) {
      success
      notifications { ${NOTIFICATION_FIELDS} }
    }
  }
`;

export interface NotificationMarkReadAllResult {
  notificationMarkReadAll: {
    success: boolean;
    notifications: Notification[];
  };
}

export const NOTIFICATION_MARK_UNREAD_ALL = /* GraphQL */ `
  mutation NotificationMarkUnreadAll($input: NotificationEntityInput!) {
    notificationMarkUnreadAll(input: $input) {
      success
      notifications { ${NOTIFICATION_FIELDS} }
    }
  }
`;

export interface NotificationMarkUnreadAllResult {
  notificationMarkUnreadAll: {
    success: boolean;
    notifications: Notification[];
  };
}

export const NOTIFICATION_SNOOZE_ALL = /* GraphQL */ `
  mutation NotificationSnoozeAll($input: NotificationEntityInput!, $snoozedUntilAt: DateTime!) {
    notificationSnoozeAll(input: $input, snoozedUntilAt: $snoozedUntilAt) {
      success
      notifications { ${NOTIFICATION_FIELDS} }
    }
  }
`;

export interface NotificationSnoozeAllResult {
  notificationSnoozeAll: {
    success: boolean;
    notifications: Notification[];
  };
}

export const NOTIFICATION_UNSNOOZE_ALL = /* GraphQL */ `
  mutation NotificationUnsnoozeAll($input: NotificationEntityInput!, $unsnoozedAt: DateTime!) {
    notificationUnsnoozeAll(input: $input, unsnoozedAt: $unsnoozedAt) {
      success
      notifications { ${NOTIFICATION_FIELDS} }
    }
  }
`;

export interface NotificationUnsnoozeAllResult {
  notificationUnsnoozeAll: {
    success: boolean;
    notifications: Notification[];
  };
}

export const NOTIFICATION_ARCHIVE = /* GraphQL */ `
  mutation NotificationArchive($id: String!) {
    notificationArchive(id: $id) {
      success
      entity { ${NOTIFICATION_FIELDS} }
    }
  }
`;

export interface NotificationArchiveResult {
  notificationArchive: {
    success: boolean;
    entity: Notification | null;
  };
}

export const NOTIFICATION_ARCHIVE_ALL = /* GraphQL */ `
  mutation NotificationArchiveAll($input: NotificationEntityInput!) {
    notificationArchiveAll(input: $input) {
      success
      notifications { ${NOTIFICATION_FIELDS} }
    }
  }
`;

export interface NotificationArchiveAllResult {
  notificationArchiveAll: {
    success: boolean;
    notifications: Notification[];
  };
}

export const NOTIFICATION_UNARCHIVE = /* GraphQL */ `
  mutation NotificationUnarchive($id: String!) {
    notificationUnarchive(id: $id) {
      success
      entity { ${NOTIFICATION_FIELDS} }
    }
  }
`;

export interface NotificationUnarchiveResult {
  notificationUnarchive: {
    success: boolean;
    entity: Notification | null;
  };
}

export const NOTIFICATION_SUBSCRIPTION_CREATE = /* GraphQL */ `
  mutation NotificationSubscriptionCreate($input: NotificationSubscriptionCreateInput!) {
    notificationSubscriptionCreate(input: $input) {
      success
      notificationSubscription { ${NOTIFICATION_SUBSCRIPTION_FIELDS} }
    }
  }
`;

export interface NotificationSubscriptionCreateResult {
  notificationSubscriptionCreate: {
    success: boolean;
    notificationSubscription: NotificationSubscription;
  };
}

export const NOTIFICATION_SUBSCRIPTION_UPDATE = /* GraphQL */ `
  mutation NotificationSubscriptionUpdate(
    $id: String!
    $input: NotificationSubscriptionUpdateInput!
  ) {
    notificationSubscriptionUpdate(id: $id, input: $input) {
      success
      notificationSubscription { ${NOTIFICATION_SUBSCRIPTION_FIELDS} }
    }
  }
`;

export interface NotificationSubscriptionUpdateResult {
  notificationSubscriptionUpdate: {
    success: boolean;
    notificationSubscription: NotificationSubscription;
  };
}

export const NOTIFICATION_SUBSCRIPTION_DELETE = /* GraphQL */ `
  mutation NotificationSubscriptionDelete($id: String!) {
    notificationSubscriptionDelete(id: $id) {
      success
    }
  }
`;

export interface NotificationSubscriptionDeleteResult {
  notificationSubscriptionDelete: {
    success: boolean;
  };
}

/**
 * Build the preferences query from the canonical category/channel lists so
 * GraphQL selection sets cannot drift from CLI validation enums.
 */
export function buildUserNotificationPreferencesQuery(
  categories: readonly string[],
  channels: readonly string[],
): string {
  const channelFields = channels.join("\n        ");
  const categorySelections = categories
    .map((category) => `${category} { ${channelFields} }`)
    .join("\n        ");
  return /* GraphQL */ `
  query UserNotificationPreferences {
    userSettings {
      id
      notificationChannelPreferences {
        ${channelFields}
      }
      notificationCategoryPreferences {
        ${categorySelections}
      }
    }
  }
`;
}

export interface NotificationChannelPreferenceFlags {
  desktop: boolean;
  mobile: boolean;
  email: boolean;
  slack: boolean;
}

export interface UserNotificationPreferencesResult {
  userSettings: {
    id: string;
    notificationChannelPreferences: NotificationChannelPreferenceFlags;
    notificationCategoryPreferences: Record<string, NotificationChannelPreferenceFlags>;
  };
}

export const VIEWER_USER_QUERY = /* GraphQL */ `
  query ViewerUser {
    viewer {
      id
      name
      email
      active
      admin
      archivedAt
    }
  }
`;

export interface ViewerUserResult {
  viewer: User;
}

export const NOTIFICATION_CATEGORY_CHANNEL_UPDATE = /* GraphQL */ `
  mutation NotificationCategoryChannelSubscriptionUpdate(
    $channel: NotificationChannel!
    $category: NotificationCategory!
    $subscribe: Boolean!
  ) {
    notificationCategoryChannelSubscriptionUpdate(
      channel: $channel
      category: $category
      subscribe: $subscribe
    ) {
      success
    }
  }
`;

export interface NotificationCategoryChannelUpdateResult {
  notificationCategoryChannelSubscriptionUpdate: {
    success: boolean;
  };
}

// ---------------------------------------------------------------------------
// Linear Docs (Document entities)
// ---------------------------------------------------------------------------

export interface DocumentReference {
  id: string;
  slugId: string;
  title: string;
  url: string;
  icon: string | null;
  color: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  trashed: boolean | null;
  documentContentId: string | null;
  project: { id: string; name: string } | null;
  /** Schema marks `Document.team` as [Internal]; team docs have no project. */
  team: { id: string; key: string; name: string } | null;
  creator: { id: string; name: string } | null;
  updatedBy: { id: string; name: string } | null;
}

export interface Document extends DocumentReference {
  /** Markdown body. Null for a document that has never had content. */
  content: string | null;
}

const DOCUMENT_REFERENCE_FIELDS = /* GraphQL */ `
  id
  slugId
  title
  url
  icon
  color
  createdAt
  updatedAt
  archivedAt
  trashed
  documentContentId
  project { id name }
  team { id key name }
  creator { id name }
  updatedBy { id name }
`;

export const DOCUMENT_QUERY = /* GraphQL */ `
  query Document($id: String!) {
    document(id: $id) {
      ${DOCUMENT_REFERENCE_FIELDS}
      content
    }
  }
`;

export interface DocumentResult {
  document: Document;
}

export const DOCUMENT_REFERENCE_QUERY = /* GraphQL */ `
  query DocumentReference($id: String!) {
    document(id: $id) { ${DOCUMENT_REFERENCE_FIELDS} }
  }
`;

export interface DocumentReferenceResult {
  document: DocumentReference;
}

export const DOCUMENTS_QUERY = /* GraphQL */ `
  query Documents(
    $first: Int!
    $after: String
    $filter: DocumentFilter
    $includeArchived: Boolean
  ) {
    documents(
      first: $first
      after: $after
      filter: $filter
      includeArchived: $includeArchived
      orderBy: updatedAt
    ) {
      nodes { ${DOCUMENT_REFERENCE_FIELDS} }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export interface DocumentsResult {
  documents: {
    nodes: DocumentReference[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

export const SEARCH_DOCUMENTS_QUERY = /* GraphQL */ `
  query SearchDocuments(
    $term: String!
    $first: Int!
    $after: String
    $includeArchived: Boolean
    $teamId: String
  ) {
    searchDocuments(
      term: $term
      first: $first
      after: $after
      includeArchived: $includeArchived
      teamId: $teamId
    ) {
      nodes {
        ${DOCUMENT_REFERENCE_FIELDS}
        content
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export interface SearchDocumentsResult {
  searchDocuments: {
    nodes: Document[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

export interface DocumentCreateInput {
  title: string;
  content?: string;
  projectId?: string;
  /** Schema marks `teamId` as [Internal]; it is how team-level docs are created. */
  teamId?: string;
  icon?: string;
  color?: string;
}

export const DOCUMENT_CREATE = /* GraphQL */ `
  mutation DocumentCreate($input: DocumentCreateInput!) {
    documentCreate(input: $input) {
      success
      document { ${DOCUMENT_REFERENCE_FIELDS} }
    }
  }
`;

export interface DocumentCreateResult {
  documentCreate: { success: boolean; document: DocumentReference };
}

export interface DocumentUpdateInput {
  title?: string;
  content?: string;
  projectId?: string;
  icon?: string;
  color?: string;
}

export const DOCUMENT_UPDATE = /* GraphQL */ `
  mutation DocumentUpdate($id: String!, $input: DocumentUpdateInput!) {
    documentUpdate(id: $id, input: $input) {
      success
      document { ${DOCUMENT_REFERENCE_FIELDS} }
    }
  }
`;

export interface DocumentUpdateResult {
  documentUpdate: { success: boolean; document: DocumentReference };
}

/** Moves the document to the trash (archived, restorable). Not a permanent delete. */
export const DOCUMENT_DELETE = /* GraphQL */ `
  mutation DocumentDelete($id: String!) {
    documentDelete(id: $id) {
      success
      entity { ${DOCUMENT_REFERENCE_FIELDS} }
    }
  }
`;

export interface DocumentDeleteResult {
  documentDelete: { success: boolean; entity: DocumentReference | null };
}

/** Restores a trashed/archived document. */
export const DOCUMENT_UNARCHIVE = /* GraphQL */ `
  mutation DocumentUnarchive($id: String!) {
    documentUnarchive(id: $id) {
      success
      entity { ${DOCUMENT_REFERENCE_FIELDS} }
    }
  }
`;

export interface DocumentUnarchiveResult {
  documentUnarchive: { success: boolean; entity: DocumentReference | null };
}

export interface DocumentComment {
  id: string;
  body: string;
  url: string;
  createdAt: string;
  updatedAt: string;
  editedAt: string | null;
  resolvedAt: string | null;
  quotedText: string | null;
  user: { id: string; name: string; email: string } | null;
  resolvingUser: { id: string; name: string } | null;
  parent: { id: string } | null;
}

const DOCUMENT_COMMENT_FIELDS = /* GraphQL */ `
  id
  body
  url
  createdAt
  updatedAt
  editedAt
  resolvedAt
  quotedText
  user { id name email }
  resolvingUser { id name }
  parent { id }
`;

export const DOCUMENT_COMMENTS_QUERY = /* GraphQL */ `
  query DocumentComments($id: String!, $first: Int!, $after: String) {
    document(id: $id) {
      id
      comments(first: $first, after: $after) {
        nodes { ${DOCUMENT_COMMENT_FIELDS} }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
`;

export interface DocumentCommentsResult {
  document: {
    id: string;
    comments: {
      nodes: DocumentComment[];
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
    };
  };
}

export const COMMENT_THREAD_QUERY = /* GraphQL */ `
  query CommentThread($id: String!) {
    comment(id: $id) {
      id
      documentContentId
      parent {
        id
      }
    }
  }
`;

export interface CommentThreadResult {
  comment: { id: string; documentContentId: string | null; parent: { id: string } | null };
}

export interface DocumentCommentCreateInput {
  documentContentId: string;
  body: string;
  parentId?: string;
}

export const DOCUMENT_COMMENT_CREATE = /* GraphQL */ `
  mutation DocumentCommentCreate($input: CommentCreateInput!) {
    commentCreate(input: $input) {
      success
      comment { ${DOCUMENT_COMMENT_FIELDS} }
    }
  }
`;

export interface DocumentCommentCreateResult {
  commentCreate: { success: boolean; comment: DocumentComment };
}
