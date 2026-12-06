// Runs once when the Next.js server starts.
export async function register() {
  // Keep the import inside this `if`: Next.js builds this file for the Edge runtime too, and only an
  // `if (process.env.NEXT_RUNTIME === "nodejs")` block is dropped from that build. An early return
  // isn't, and the Edge build then fails on pg's `fs` import.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startReviewWatcher } = await import("./lib/jira");
    startReviewWatcher();
  }
}
