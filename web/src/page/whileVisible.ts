const EVERY_MS = 60_000;

/**
 * Calls every minute while the page can be seen, and at once when it comes back into sight.
 * Returns how to stop.
 */
export function whileVisible(act: (isReturn: boolean) => void): () => void {
  const actIfSeen = (isReturn: boolean) => {
    if (!document.hidden) act(isReturn);
  };
  const onChange = () => {
    actIfSeen(true);
  };
  const timer = setInterval(actIfSeen, EVERY_MS, false);
  document.addEventListener('visibilitychange', onChange);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onChange);
  };
}
