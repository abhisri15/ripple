export const workItemAri = (cloudId, issueId) => `ari:cloud:jira:${cloudId}:issue/${issueId}`;
export const twgWorkItemDeployments = async () => ({ data: { jiraWorkItemLinkedExternalDeployments: { edges: [] } } });
