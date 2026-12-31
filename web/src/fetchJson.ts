const ATTEMPTS = 3;
/** NOAA's services now and then answer 502 or 504, and are fine a moment later. */
const WAIT_BEFORE_RETRY_MS = 1000;
const LONGEST_WAIT_MS = 20_000;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR = 500;

/** Reads JSON from a public service. `what` starts the sentence that tells of a failure. */
export async function fetchJson(url: string, what: string): Promise<unknown> {
  let problem = '';
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) {
      await new Promise((resolve) => setTimeout(resolve, WAIT_BEFORE_RETRY_MS * (attempt - 1)));
    }
    const signal = AbortSignal.timeout(LONGEST_WAIT_MS);
    const answer = await fetch(url, { signal }).catch(() => null);
    if (answer === null) {
      problem = 'The server could not be reached.';
    } else if (answer.ok) {
      const content = (await answer.json().catch(() => undefined)) as unknown;
      if (content !== undefined) return content;
      problem = 'The answer could not be read.';
    } else {
      problem = `The server answered ${answer.status}.`;
      const canPass = answer.status >= HTTP_SERVER_ERROR;
      if (!canPass && answer.status !== HTTP_TOO_MANY_REQUESTS) break;
    }
  }
  throw new Error(`${what} could not be loaded. ${problem}`);
}
