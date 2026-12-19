/** Invalid usage or invalid configuration. The CLI maps it to exit code 2. */
export class UsageError extends Error {
  override name = 'UsageError';
}
