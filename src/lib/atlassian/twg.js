import api from '@forge/api';

/**
 * Teamwork Graph (TWG) helpers.
 * Rules learned from the day-1 checks:
 *  1. TWG calls ALWAYS run as the current user (only from resolvers / Rovo actions, never triggers).
 *  2. Every query needs an operation name shaped `company_operation`, e.g. `ripple_echo`.
 *  3. Curated queries need an `X-Query-Context` header naming the site:
 *     ari:cloud:platform::site/<cloudId>
 */
export async function twgQuery(query, variables = {}, { cloudId } = {}) {
  const operationName = (query.match(/query\s+([A-Za-z0-9_]+)/) || [])[1];
  const headers = cloudId ? { 'X-Query-Context': `ari:cloud:platform::site/${cloudId}` } : undefined;
  const response = await api.asUser().requestTeamworkGraph(query, variables, operationName, undefined, headers);
  // Depending on the @forge/api version this is a fetch-style Response or already-parsed JSON.
  if (response && typeof response.json === 'function') return response.json();
  return response;
}

/** Simplest possible call: proves the app can reach the Teamwork Graph at all. */
export const twgEcho = () => twgQuery(`query ripple_echo { echo(myString: "Ripple says hi") }`);

/** ARI (Atlassian's global ID) of a Jira work item. Confirmed format: ...:issue/<numeric issue id>. */
export const workItemAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;

export const userAri = (accountId) => `ari:cloud:identity::user/${accountId}`;

/** Curated query: Jira work items assigned to a user. Proves TWG can read Jira work items. */
export const twgAssignedWorkItems = (accountId, cloudId) =>
  twgQuery(
    `query ripple_assignedWork($userId: ID!) {
      atlassianUserAssignedJiraWorkItems(userId: $userId, first: 10) {
        edges { node { __typename ... on JiraWorkItem { id key summary status { name } } } }
        pageInfo { hasNextPage }
      }
    }`,
    { userId: userAri(accountId) },
    { cloudId }
  );

/** Curated query: deployments linked to a work item. This is how Ripple can tell "Done" from "live". */
export const twgWorkItemDeployments = (workItemAri, cloudId) =>
  twgQuery(
    `query ripple_workItemDeployments($id: ID!) {
      jiraWorkItemLinkedExternalDeployments(id: $id, first: 10) {
        edges { node { __typename } }
        pageInfo { hasNextPage }
      }
    }`,
    { id: workItemAri },
    { cloudId }
  );
