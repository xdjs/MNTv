/** One Spotify app switch per selection. An idle failure at Home should
 * never turn into a retry for a different song. The timer only releases
 * the existing Play control. It never opens another app. */
export class SpotifyHandoff {
  private pending: string | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private retry: string | null = null;

  constructor(private readonly changed?: (uri: string | null) => void) {}

  begin(uri: string) {
    if (this.pending === uri) return false;
    this.clear();
    this.pending = uri;
    this.timer = setTimeout(() => this.failed(), 30_000);
    return true;
  }

  received(uri: string) {
    if (uri === this.pending || uri === this.retry) this.clear();
  }

  failed() {
    if (!this.pending) return;
    this.retry = this.pending;
    this.cancel();
    this.changed?.(this.retry);
  }

  canRetry(uri: string) { return this.retry === uri; }
  waiting(uri: string) { return this.pending === uri; }

  clear() {
    this.cancel();
    if (this.retry) this.changed?.(null);
    this.retry = null;
  }

  cancel() {
    clearTimeout(this.timer);
    this.pending = null;
  }
}
