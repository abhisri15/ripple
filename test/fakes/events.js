// Fake @forge/events: records pushed jobs; InvocationError is a plain marker object.
export const pushed = [];
export class Queue {
  constructor({ key }) { this.key = key; }
  async push(event) { pushed.push({ queue: this.key, ...event }); return { jobId: `job-${pushed.length}` }; }
}
export class InvocationError {
  constructor(retryOptions) { this.retryOptions = retryOptions; }
}
export const InvocationErrorCode = {
  FUNCTION_RETRY_REQUEST: 'FUNCTION_RETRY_REQUEST',
  FUNCTION_UPSTREAM_RATE_LIMITED: 'FUNCTION_UPSTREAM_RATE_LIMITED',
};
