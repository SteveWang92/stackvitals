// Shared error-to-message helper for collectors; the fallback names the source so a
// non-Error throw still points at the adapter that produced it. `fetch` reports every network
// failure as "fetch failed" and names the reason, such as a refused connection, in the cause.
export function getErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) {
    return fallback;
  }

  const { cause } = error as { cause?: { message?: string; code?: string } };
  const reason = cause?.message || cause?.code;

  return reason ? `${error.message}: ${reason}` : error.message;
}
