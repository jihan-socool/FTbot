// The bot's AI for TikTok tests: it does what the scan's prompt asks, from the prompt's own numbers. The end-to-end test
// also loads it into the fake Claude CLI (FAKE_CLAUDE_TEXT_SCRIPT).
export function followsInstructions(prompt: string): string {
  const rows = JSON.parse(prompt.slice(prompt.lastIndexOf("Posts:\n") + 7)) as Array<{ postId: string; goal: string; observedAt: number; comparisons: Array<{ metric: string; ratio: number }> }>;
  return JSON.stringify(rows.map(({ postId, goal, observedAt, comparisons }) => {
    const beats = comparisons.filter((one) => one.ratio >= 1.2).map((one) => one.metric);
    const decision = beats.length > 1 ? "PROMOTE" : comparisons[0]!.ratio < 1 ? "SKIP" : "WATCH";
    return { postId, goal, observedAt, decision, metrics: beats, rationale: "It holds people longer than usual." };
  }));
}

export default (prompt: string): string | undefined => (prompt.startsWith("You review a TikTok account") ? followsInstructions(prompt) : undefined);
