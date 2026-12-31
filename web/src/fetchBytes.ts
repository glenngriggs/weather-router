const LONGEST_WAIT_MS = 20_000;
const TRIES = 2;

/** Reads one of the site's own files. `what` starts the sentence that tells of a failure. */
export async function fetchBytes(url: string, what: string): Promise<Uint8Array<ArrayBuffer>> {
  for (let tried = 1; ; tried++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(LONGEST_WAIT_MS) });
      if (!response.ok) throw new Error(`The server answered ${response.status}.`);
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (tried === TRIES) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`${what} could not be loaded. ${reason}`, { cause: error });
      }
    }
  }
}
