// Words spoken on a Live call and what a stranger sent are never logged: such turns show `text=(spoken)` and `text=(inbound)`.

export interface TurnStartLog {
  botId: string;
  text: string;
  images: number;
  depth: number;
  card: boolean;
  spoken: boolean;
  inbound?: boolean;
}

const LOGGED_CHARS = 70;

export function turnStartLogLine(turn: TurnStartLog): string {
  const text = turn.spoken ? "(spoken)" : turn.inbound ? "(inbound)" : JSON.stringify(turn.text.slice(0, LOGGED_CHARS));
  return `[omb-turn] bot=${turn.botId} text=${text} images=${turn.images} depth=${turn.depth} card=${turn.card}`;
}
