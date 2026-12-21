import { Logger } from './logger';

/** A lifetime shared by cancellable work and resources requiring explicit cleanup. */
export class ResourceScope {
    private readonly controller = new AbortController();
    private readonly releases = new Set<() => void>();
    public get signal(): AbortSignal { return this.controller.signal; }

    /** The returned function can release early, dropping the captured resource immediately. */
    public own(cleanup: () => void): () => void {
        const release = () => {
            if (!this.releases.delete(release)) return;
            try { cleanup(); } catch (error) { Logger.error(error); }
        };
        this.releases.add(release);
        if (this.signal.aborted) release();
        return release;
    }

    public close(): void {
        if (this.signal.aborted) return;
        this.controller.abort();
        for (const release of [...this.releases].reverse()) release();
    }
}
