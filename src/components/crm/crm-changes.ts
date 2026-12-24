import { useEffect } from "react";
import { listenLiveFrames } from "@/lib/live-events";

/** Runs `read` whenever a person or a bot changed the customers or what bots submitted. */
export function useCrmChanges(read: () => void) {
  useEffect(() => listenLiveFrames({ onFrame: (frame) => { if (frame.kind === "crm") read(); }, onMissedFrames: read }), [read]);
}
