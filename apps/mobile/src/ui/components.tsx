// Small shared pieces: the connection banner, a bot's avatar and status, an approval or question card, and a message.
import Markdown from "@ronradtke/react-native-markdown-display";
import * as Haptics from "expo-haptics";
import { SymbolView } from "expo-symbols";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from "react-native";

import type { ConnectionStatus } from "../core/connection.ts";
import { connectionLine } from "./connection-line.ts";
import { botStatus, cardNeedsComputer, cardOpen, messageText, workLine, type OptionCardData, type WireBot, type WireMessage } from "../lib/model.ts";
import { isPlanetBody, planetForColor, type PlanetBodyId } from "../../../../packages/phone-protocol/src/planet-bodies.ts";
import { widgetActions, widgetFields, widgetInitialValues, widgetScope, widgetToText, type WidgetOther, type WidgetValues } from "../../../../packages/phone-protocol/src/widget.ts";
import { WidgetForm } from "./widget-form.tsx";
import { PlanetAvatar } from "./planet-avatar.tsx";
import { botColor, type, useTheme, type Theme } from "./theme.ts";

export function ConnectionBanner({ status, onRetry }: { status: ConnectionStatus | null; onRetry(): void }) {
  const theme = useTheme();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (status?.kind !== "waiting") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status]);
  const line = connectionLine(status, now);
  if (!line) return null;
  const color = line.tone === "stop" ? theme.danger : line.tone === "warn" ? theme.needs : theme.muted;
  return (
    <View style={[styles.banner, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]} accessibilityRole="summary">
      {line.tone === "info" && !line.retry ? <ActivityIndicator size="small" color={theme.muted} /> : null}
      <Text style={[type.footnote, { color, flex: 1 }]}>{line.text}</Text>
      {line.retry ? (
        <Pressable onPress={onRetry} hitSlop={10} accessibilityRole="button">
          <Text style={[type.footnote, { color: theme.accent, fontWeight: "600" }]}>Try again</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

type AvatarBot = Pick<WireBot, "name" | "color" | "mascotBody" | "defaultBot">;

/** The planet a bot is drawn as: its picked planet, or for the default look Earth for the main bot and its colour's
 * planet for the rest, as on the computer. Null for the other mascots, which the phone draws as an initial. */
export function botPlanet(bot: AvatarBot): PlanetBodyId | null {
  if (isPlanetBody(bot.mascotBody)) return bot.mascotBody;
  if (bot.mascotBody && bot.mascotBody !== "cursor") return null;
  return bot.defaultBot ? "planet-earth" : planetForColor(bot.color);
}

export function BotAvatar({ bot, size = 40, working = false }: { bot: AvatarBot; size?: number; working?: boolean }) {
  const planet = botPlanet(bot);
  if (planet) return <PlanetAvatar body={planet} size={size} working={working} />;
  const initial = (bot.name.trim()[0] ?? "?").toUpperCase();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: botColor(bot.color), alignItems: "center", justifyContent: "center" }}>
      <Text style={{ color: "#fff", fontWeight: "700", fontSize: size * 0.42 }}>{initial}</Text>
    </View>
  );
}

export function StatusPill({ bot }: { bot: WireBot }) {
  const theme = useTheme();
  const status = botStatus(bot);
  if (status.tone === "idle") return null;
  const color = status.tone === "needs" ? theme.needs : status.tone === "working" ? theme.working : theme.muted;
  return (
    <View style={[styles.pill, { borderColor: color }]}>
      <Text style={[type.caption, { color, fontWeight: "600" }]}>{status.label}</Text>
    </View>
  );
}

/** An approval or a question: its options as full-width 44-point buttons, Deny kept apart from the rest. */
export function CardView({ card, onAnswer }: { card: OptionCardData; onAnswer(answer: string): Promise<void> }) {
  const theme = useTheme();
  const [pending, setPending] = useState<string | null>(null);
  const open = cardOpen(card);
  const computerOnly = open && cardNeedsComputer(card);
  const approval = !!card.tool || card.requestType === "permission";
  const press = async (option: string) => {
    if (pending) return;
    setPending(option);
    void Haptics.selectionAsync();
    try {
      await onAnswer(option);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      Alert.alert("Not sent", error instanceof Error ? error.message : String(error));
    } finally {
      setPending(null);
    }
  };
  const settled = card.answered ? `Answered: ${card.answeredText ?? card.answered}` : card.expired ? "Expired" : card.stopped ? "Stopped" : card.dismissed ? "Dismissed" : null;
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }]}>
      <View style={styles.cardLabel}>
        <SymbolView name={approval ? "checkmark.shield" : "questionmark.bubble"} size={13} tintColor={open ? theme.needs : theme.faint} />
        <Text style={[type.footnote, { color: open ? theme.needs : theme.faint, fontWeight: "600" }]}>{approval ? "Approval" : "Question"}</Text>
      </View>
      <Text style={[type.headline, { color: theme.text }]}>{card.title}</Text>
      {card.subtitle ? <Text style={[type.subhead, { color: theme.muted }]}>{card.subtitle}</Text> : null}
      {settled ? <Text style={[type.footnote, { color: theme.muted }]}>{settled}</Text> : null}
      {computerOnly ? <Text style={[type.footnote, { color: theme.muted }]}>Answer this one on the computer: it needs more than a choice.</Text> : null}
      {open && !computerOnly ? (
        <View style={{ gap: 8, marginTop: 4 }}>
          {card.options.map((option) => {
            const deny = option === "Deny";
            const primary = !deny && option === card.options[0];
            return (
              <Pressable
                key={option}
                accessibilityRole="button"
                disabled={!!pending}
                onPress={() => void press(option)}
                style={({ pressed }) => [
                  styles.option,
                  { backgroundColor: primary ? theme.accent : theme.surfaceRaised, opacity: pressed || (pending && pending !== option) ? 0.6 : 1 },
                ]}
              >
                {pending === option ? <ActivityIndicator color={primary ? theme.accentText : theme.text} /> : null}
                <Text style={[type.body, { color: primary ? theme.accentText : deny ? theme.danger : theme.text, fontWeight: "600" }]}>{option}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function markdownStyles(theme: Theme, mine: boolean) {
  const color = mine ? theme.userText : theme.text;
  return {
    body: { ...type.body, color },
    paragraph: { marginTop: 0, marginBottom: 6 },
    code_inline: { backgroundColor: theme.surfaceRaised, color: theme.text, borderRadius: 4, paddingHorizontal: 4 },
    fence: { backgroundColor: theme.surfaceRaised, color: theme.text, borderRadius: 8, padding: 10, borderWidth: 0 },
    code_block: { backgroundColor: theme.surfaceRaised, color: theme.text, borderRadius: 8, padding: 10 },
    link: { color: mine ? theme.userText : theme.accent, textDecorationLine: "underline" as const },
    blockquote: { backgroundColor: "transparent", borderLeftColor: theme.border, borderLeftWidth: 3, paddingLeft: 8 },
    bullet_list: { marginBottom: 6 },
    ordered_list: { marginBottom: 6 },
  };
}

type WidgetTree = Parameters<typeof widgetToText>[0];

const FIELD_TYPES = new Set(["Select", "DatePicker", "TimePicker", "DayPicker", "Checkbox", "RadioGroup", "Input", "Textarea"]);
const isControl = (node: { type?: unknown; fieldName?: unknown }) =>
  node?.type === "Button" || FIELD_TYPES.has(String(node?.type)) || (node?.type === "Label" && typeof node.fieldName === "string");

const withoutControls = <T extends { type?: unknown; name?: unknown; children?: unknown }>(node: T): T =>
  node.type === "ListView" && typeof node.name === "string"
    ? { ...node, children: [] }
    : Array.isArray(node.children)
      ? {
          ...node,
          children: node.children
            .filter((child: { type?: unknown; fieldName?: unknown }) => !isControl(child))
            .map((child: { children?: unknown }) => withoutControls(child)),
        }
      : node;

/** A widget's text without its buttons and fields: those are drawn under it. */
export const widgetBody = ({ confirm: _confirm, cancel: _cancel, ...root }: WidgetTree): string =>
  widgetToText(withoutControls(root as WidgetTree)).replace(/\n{3,}/g, "\n\n").trim();

/** A bot's widget: its readable text, its fields and its buttons. */
function WidgetView({ message, onPress }: { message: WireMessage; onPress?(ref: string, values?: WidgetValues, other?: WidgetOther): Promise<void> }) {
  const theme = useTheme();
  const [pending, setPending] = useState<string | null>(null);
  const widget = message.widget!;
  const actions = widgetActions(widget.root).filter((action) => !action.client);
  const fields = widgetFields(widget.root);
  const [values, setValues] = useState<WidgetValues>(() => widgetInitialValues(widget.root));
  const [other, setOther] = useState<WidgetOther>({});
  const press = async (ref: string) => {
    if (pending || !onPress) return;
    const action = actions.find((one) => one.ref === ref);
    const names = action?.tone === "cancel" ? [] : widgetFields(widgetScope(widget.root, ref), widget.root).map((field) => field.name);
    const sent = Object.fromEntries(names.filter((name) => name in values).map((name) => [name, values[name]!]));
    const typed = Object.fromEntries(names.filter((name) => other[name] !== undefined).map((name) => [name, other[name]!]));
    setPending(ref);
    void Haptics.selectionAsync();
    try {
      await onPress(ref, names.length ? sent : undefined, Object.keys(typed).length ? typed : undefined);
    } catch (error) {
      Alert.alert("Not sent", error instanceof Error ? error.message : String(error));
    } finally {
      setPending(null);
    }
  };
  return (
    <View style={[styles.row, styles.theirs]}>
      <View style={[styles.card, { backgroundColor: theme.botBubble, maxWidth: "86%" }]}>
        <Markdown style={markdownStyles(theme, false)}>{widgetBody(widget.root)}</Markdown>
        {widget.settled ? (
          <Text style={[type.footnote, { color: theme.muted }]}>Answered: {widget.settled.label}</Text>
        ) : !onPress ? null : (
          <View style={{ gap: 8, marginTop: 4 }}>
            {fields.length ? (
              <WidgetForm
                fields={fields}
                values={values}
                other={other}
                disabled={!!pending}
                onValue={(name, value) => setValues((now) => ({ ...now, [name]: value }))}
                onOther={(name, text) => setOther((now) => {
                  const next = { ...now };
                  if (text === undefined) delete next[name];
                  else next[name] = text;
                  return next;
                })}
              />
            ) : null}
            {actions.map((action, index) => {
              const primary = index === 0 && action.tone !== "cancel";
              return (
                <Pressable
                  key={action.ref}
                  accessibilityRole="button"
                  disabled={!!pending}
                  onPress={() => void press(action.ref)}
                  style={({ pressed }) => [styles.option, { backgroundColor: primary ? theme.accent : theme.surfaceRaised, opacity: pressed || (pending && pending !== action.ref) ? 0.6 : 1 }]}
                >
                  {pending === action.ref ? <ActivityIndicator color={primary ? theme.accentText : theme.text} /> : null}
                  <Text style={[type.body, { color: primary ? theme.accentText : theme.text, fontWeight: "600" }]}>{action.label}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    </View>
  );
}

export function MessageBubble({ message, onAnswer, onPress }: { message: WireMessage; onAnswer?(answer: string): Promise<void>; onPress?(ref: string, values?: WidgetValues, other?: WidgetOther): Promise<void> }) {
  const theme = useTheme();
  if (message.kind === "widget" && message.widget?.root) return <WidgetView key={message.widget.rev ?? 0} message={message} onPress={onPress} />;
  if (message.card) {
    return (
      <View style={{ paddingHorizontal: 12, paddingVertical: 6 }}>
        <CardView card={message.card} onAnswer={onAnswer ?? (async () => {})} />
      </View>
    );
  }
  const work = workLine(message);
  const files = message.attachments?.length ?? 0;
  if (work) {
    return (
      <View style={styles.work}>
        <SymbolView name="hammer" size={12} tintColor={theme.muted} />
        <Text numberOfLines={2} style={[type.footnote, { color: theme.muted, flex: 1 }]}>
          {files ? `${files === 1 ? "1 attachment" : `${files} attachments`} · ${work}` : work}
        </Text>
      </View>
    );
  }
  const text = messageText(message);
  const mine = message.role === "user";
  if (text === null || !text.trim()) {
    if (!files) return null;
    return (
      <View style={[styles.row, mine ? styles.mine : styles.theirs]}>
        <Text style={[type.footnote, { color: theme.muted }]}>{files === 1 ? "1 attachment — open it on the computer" : `${files} attachments — open them on the computer`}</Text>
      </View>
    );
  }
  if (!mine) {
    return (
      <View style={[styles.row, styles.theirs]}>
        <View style={[styles.bubble, { backgroundColor: theme.botBubble }]}>
          <Markdown style={markdownStyles(theme, false)}>{text}</Markdown>
        </View>
      </View>
    );
  }
  return (
    <View style={[styles.row, styles.mine]}>
      <View style={[styles.bubble, { backgroundColor: theme.userBubble }]}>
        <Markdown style={markdownStyles(theme, true)}>{text}</Markdown>
      </View>
    </View>
  );
}

/** The line under a bot's last message while it has a turn running. */
export function WorkingRow({ bot, step }: { bot: AvatarBot; step?: string | null }) {
  const theme = useTheme();
  return (
    <View style={styles.working} accessibilityLabel={`${bot.name} is working`}>
      <BotAvatar bot={bot} size={26} working />
      <Text numberOfLines={1} style={[type.footnote, { color: theme.muted, flex: 1 }]}>{step ? `${step}…` : "Working…"}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  card: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, gap: 6 },
  cardLabel: { flexDirection: "row", alignItems: "center", gap: 5 },
  option: { minHeight: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8, paddingHorizontal: 16 },
  row: { paddingHorizontal: 12, paddingVertical: 3, flexDirection: "row" },
  mine: { justifyContent: "flex-end" },
  theirs: { justifyContent: "flex-start" },
  bubble: { maxWidth: "86%", borderRadius: 20, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 2 },
  reply: { paddingHorizontal: 16, paddingVertical: 6 },
  work: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 3 },
  working: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
});
