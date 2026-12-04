// Watching a child process's output for a marker (the quickstart's ready line, a fixture's READY).
// Output arrives in chunks of any size, so a marker can be split across two chunks; only the tail of what
// was seen is kept, so a long-running child does not grow the buffer.

/**
 * @param {(seen: string) => boolean} test says whether the marker is in the text it is given
 * @param {number} [keep] how much of the most recent output to remember between chunks
 * @returns {(chunk: string) => boolean} call it with each chunk; true once the marker has been seen
 */
export function watchOutput(test, keep = 4096) {
    let window = "";
    return (chunk) => {
        // look at everything first and only then trim: a chunk can carry the marker and more than `keep` after it
        const seen = window + chunk;
        window = seen.slice(-keep);
        return test(seen);
    };
}
