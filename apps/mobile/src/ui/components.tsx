// Small shared pieces: the connection banner, a bot's avatar and status, an approval or question card, and a message.
import { splitAttachmentTags, type Tagged } from "../lib/attachments.ts";
import Markdown from "@ronradtke/react-native-markdown-display";
import { MenuView, type MenuAction } from "@expo/ui/community/menu";
import { useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { SymbolView } from "expo-symbols";
import { useEffect, useState, type ReactNode } from "react";
import { ActionSheetIOS, ActivityIndicator, Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { REACTIONS } from "../../../../packages/phone-protocol/src/reactions.ts";

import type { ConnectionStatus } from "../core/connection.ts";
import { connectionLine, quietDrop } from "./connection-line.ts";
import { botStatus, cardAnswered, cardChoices, cardNeedsComputer, cardOpen, oneTapQuestion, handoffOpen, handoffText, messageText, workLine, type OptionCardData, type Outgoing, type WireBot, type WireMessage } from "../lib/model.ts";
import { isPlanetBody, planetForColor, type PlanetBodyId } from "../../../../packages/phone-protocol/src/planet-bodies.ts";
import { widgetActions, widgetFields, widgetInitialValues, widgetScope, widgetToText, type WidgetOther, type WidgetValues } from "../../../../packages/phone-protocol/src/widget.ts";
import { useFtbot } from "../state/ftbot.tsx";
import { WidgetForm } from "./widget-form.tsx";
import { PlanetAvatar } from "./planet-avatar.tsx";
import { botColor, type, useTheme, type Theme } from "./theme.ts";
import { useCovered } from "./lock.ts";
import { dividerTime, rowTime } from "./time.ts";
import { t } from "./i18n.ts";

export function ConnectionBanner({ status, onRetry }: { status: ConnectionStatus | null; onRetry(): void }) {
  const theme = useTheme();
  const router = useRouter();
  const { online, droppedAt, model } = useFtbot();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setNow(Date.now());
    if (status?.kind !== "waiting" && droppedAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status, droppedAt]);
  const line = connectionLine(status, now, online);
  if (!line || quietDrop(line.tone, droppedAt, now)) return null;
  const asOf = model.synced && droppedAt !== null && status?.kind !== "stopped" ? t("Last updated {time}", { time: rowTime(droppedAt, now) }) : null;
  const color = line.tone === "stop" ? theme.danger : line.tone === "warn" ? theme.needs : theme.muted;
  return (
    <View style={[styles.banner, { backgroundColor: theme.surfaceRaised, borderColor: theme.border }]} accessibilityRole="summary">
      {line.tone === "info" && !line.retry ? <ActivityIndicator size="small" color={theme.muted} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[type.footnote, { color }]}>{line.text}</Text>
        {asOf ? <Text style={[type.footnote, { color: theme.faint }]}>{asOf}</Text> : null}
      </View>
      {line.retry ? (
        <Pressable onPress={onRetry} hitSlop={10} accessibilityRole="button">
          <Text style={[type.footnote, { color: theme.accent, fontWeight: "600" }]}>{t("Try again")}</Text>
        </Pressable>
      ) : line.tone === "stop" ? (
        <Pressable onPress={() => router.push("/pair")} hitSlop={10} accessibilityRole="button">
          <Text style={[type.footnote, { color: theme.accent, fontWeight: "600" }]}>{t("Pair again")}</Text>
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
  const question = oneTapQuestion(card)?.question;
  const press = async (option: string) => {
    if (pending) return;
    setPending(option);
    void Haptics.selectionAsync();
    try {
      await onAnswer(option);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (error) {
      Alert.alert(t("Not sent"), error instanceof Error ? error.message : String(error));
    } finally {
      setPending(null);
    }
  };
  const answered = cardAnswered(card);
  const settled = answered ? t("Answered: {answer}", { answer: answered }) : card.expired ? t("Expired") : card.stopped ? t("Stopped") : card.dismissed ? t("Dismissed") : null;
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }]}>
      <View style={styles.cardLabel}>
        <SymbolView name={approval ? "checkmark.shield" : "questionmark.bubble"} size={13} tintColor={open ? theme.needs : theme.faint} />
        <Text style={[type.footnote, { color: open ? theme.needs : theme.faint, fontWeight: "600" }]}>{approval ? t("Approval") : t("Question")}</Text>
      </View>
      <Text style={[type.headline, { color: theme.text }]}>{question ?? card.title}</Text>
      {card.subtitle && card.subtitle !== question ? <Text style={[type.subhead, { color: theme.muted }]}>{card.subtitle}</Text> : null}
      {settled ? <Text style={[type.footnote, { color: theme.muted }]}>{settled}</Text> : null}
      {computerOnly ? <Text style={[type.footnote, { color: theme.muted }]}>{t("Answer this one on the computer: it needs more than a choice.")}</Text> : null}
      {open && !computerOnly ? (
        <View style={{ gap: 8, marginTop: 4 }}>
          {cardChoices(card).map((option, index) => {
            const deny = option === "Deny";
            const primary = !deny && index === 0;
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

const copyCode = (code: string) => {
  void Clipboard.setStringAsync(code);
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
};

function Rich({ text, mine }: { text: string; mine: boolean }) {
  const theme = useTheme();
  return <Markdown style={markdownStyles(theme, mine)} colorScheme={theme.dark ? "dark" : "light"} onCopyCode={copyCode}>{text}</Markdown>;
}

const mono = { fontFamily: "Menlo" };

function markdownStyles(theme: Theme, mine: boolean) {
  const color = mine ? theme.userText : theme.text;
  return {
    body: { ...type.body, color },
    paragraph: { marginTop: 0, marginBottom: 6 },
    code_inline: { backgroundColor: theme.surfaceRaised, color: theme.text, borderRadius: 4, paddingHorizontal: 4, borderWidth: 0, ...mono },
    fence: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border, marginVertical: 4, overflow: "hidden" as const },
    fence_header: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "center" as const, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: theme.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border },
    fence_language_label: { ...type.caption, ...mono, color: theme.muted },
    fence_copy_text: { ...type.caption, color: theme.muted },
    fence_code: { backgroundColor: theme.surfaceRaised, padding: 10 },
    fence_token: { fontSize: 13, lineHeight: 19, ...mono },
    code_block: { backgroundColor: theme.surfaceRaised, color: theme.text, borderRadius: 8, padding: 10, borderWidth: 0, ...mono },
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
        <Rich text={widgetBody(widget.root)} mine={false} />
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

export interface MessageActions {
  select?(text: string): void;
  react?(emoji: string, on: boolean): void;
  edit?(text: string): void;
  pin?: { pinned: boolean; toggle(): void };
}

/** The person's own reactions: on a computer only they use, the server records them as "user". */
const reactedByYou = (message: WireMessage, emoji: string) => !!message.reactions?.some((reaction) => reaction.emoji === emoji && reaction.by === "user");

function MessageMenu({ message, text, actions, children }: { message: WireMessage; text: string; actions?: MessageActions; children: ReactNode }) {
  const theme = useTheme();
  if (!actions) return <View style={styles.menuBox}>{children}</View>;
  const menu: MenuAction[] = [
    { id: "copy", title: "Copy", image: "doc.on.doc" },
    ...(actions.react ? [{
      id: "react", title: "React", image: "face.smiling" as const,
      subactions: REACTIONS.map((emoji): MenuAction => ({ id: `react:${emoji}`, title: emoji, state: reactedByYou(message, emoji) ? "on" : "off" })),
    }] : []),
    ...(actions.select ? [{ id: "select", title: "Select Text", image: "selection.pin.in.out" as const }] : []),
    ...(actions.edit ? [{ id: "edit", title: "Edit", image: "pencil" as const }] : []),
    ...(actions.pin ? [{ id: "pin", title: actions.pin.pinned ? "Unpin" : "Pin", image: actions.pin.pinned ? "pin.slash" as const : "pin" as const }] : []),
  ];
  const run = (id: string) => {
    if (id === "copy") void Clipboard.setStringAsync(text);
    else if (id === "select") actions.select?.(text);
    else if (id === "edit") actions.edit?.(text);
    else if (id === "pin") actions.pin?.toggle();
    else if (id.startsWith("react:")) {
      const emoji = id.slice("react:".length);
      actions.react?.(emoji, !reactedByYou(message, emoji));
    }
  };
  return (
    <MenuView style={styles.menuBox} shouldOpenOnLongPress actions={menu} colorScheme={theme.dark ? "dark" : "light"} onPressAction={(event) => run(event.nativeEvent.event)}>
      {children}
    </MenuView>
  );
}

function Reactions({ message, mine, onToggle }: { message: WireMessage; mine: boolean; onToggle?(emoji: string, on: boolean): void }) {
  const theme = useTheme();
  const counts = new Map<string, number>();
  for (const reaction of message.reactions ?? []) counts.set(reaction.emoji, (counts.get(reaction.emoji) ?? 0) + 1);
  if (!counts.size) return null;
  return (
    <View style={[styles.reactions, mine ? { justifyContent: "flex-end" } : null]}>
      {[...counts].map(([emoji, count]) => {
        const yours = reactedByYou(message, emoji);
        return (
          <Pressable
            key={emoji}
            accessibilityRole="button"
            accessibilityLabel={`${emoji} ${count}`}
            accessibilityState={{ selected: yours }}
            disabled={!onToggle}
            onPress={() => onToggle?.(emoji, !yours)}
            style={[styles.reaction, { backgroundColor: yours ? theme.surfaceRaised : theme.surface, borderColor: yours ? theme.unread : theme.border }]}
          >
            <Text style={type.footnote}>{emoji}</Text>
            {count > 1 ? <Text style={[type.caption, { color: theme.muted }]}>{count}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** A message the phone has not handed to the computer yet: faded while it goes, red once it failed. */
export function OutgoingBubble({ outgoing, onRetry, onDiscard }: { outgoing: Outgoing; onRetry(): void; onDiscard(): void }) {
  const theme = useTheme();
  const failed = outgoing.error !== undefined;
  const options = () => ActionSheetIOS.showActionSheetWithOptions(
    { title: outgoing.error, options: ["Try Again", "Delete Message", "Cancel"], destructiveButtonIndex: 1, cancelButtonIndex: 2 },
    (index) => (index === 0 ? onRetry() : index === 1 ? onDiscard() : undefined),
  );
  return (
    <Pressable
      accessibilityRole={failed ? "button" : undefined}
      accessibilityLabel={failed ? `Not sent: ${outgoing.text}` : undefined}
      accessibilityHint={failed ? "Tap to try again" : undefined}
      disabled={!failed}
      onPress={onRetry}
      onLongPress={options}
      style={[styles.row, styles.mine]}
    >
      <View style={styles.outgoing}>
        <View style={[styles.bubble, { backgroundColor: theme.userBubble, opacity: failed ? 0.55 : 0.7 }]}>
          <Rich text={outgoing.text} mine />
        </View>
        {failed ? <SymbolView name="exclamationmark.circle.fill" size={20} tintColor={theme.danger} /> : null}
      </View>
      {failed ? <Text style={[type.caption, { color: theme.danger, marginTop: 3 }]}>Not sent. Tap to try again.</Text> : null}
    </Pressable>
  );
}

const IMAGE_WIDTH = 240;

function ChatImage({ uri, path, from, name }: { uri?: string; path?: string; from?: { threadId: string; messageId: string }; name?: string }) {
  const theme = useTheme();
  const { image } = useFtbot();
  const [source, setSource] = useState<string | null>(uri ?? null);
  const [failed, setFailed] = useState(false);
  const [ratio, setRatio] = useState(4 / 3);
  const [viewing, setViewing] = useState(false);
  const covered = useCovered();
  useEffect(() => {
    if (uri || !path) return;
    let live = true;
    image(path, from).then((data) => live && setSource(data), () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [uri, path, from?.threadId, from?.messageId, image]); // eslint-disable-line react-hooks/exhaustive-deps
  const label = name || "Picture";
  if (!source) {
    return (
      <View accessibilityLabel={failed ? `${label}, not available` : `${label}, loading`} style={[styles.image, styles.imagePending, { aspectRatio: ratio, backgroundColor: theme.surface }]}>
        {failed ? <SymbolView name="photo.badge.exclamationmark" size={28} tintColor={theme.faint} /> : <ActivityIndicator />}
      </View>
    );
  }
  return (
    <>
      <Pressable accessibilityRole="imagebutton" accessibilityLabel={label} onPress={() => setViewing(true)}>
        <Image
          source={{ uri: source }}
          onLoad={(event) => {
            const { width, height } = event.nativeEvent.source;
            if (width && height) setRatio(Math.min(2, Math.max(0.5, width / height)));
          }}
          style={[styles.image, { aspectRatio: ratio, backgroundColor: theme.surface }]}
        />
      </Pressable>
      <Modal visible={viewing && !covered} animationType="fade" presentationStyle="fullScreen" onRequestClose={() => setViewing(false)}>
        <View style={styles.viewer}>
          <ScrollView maximumZoomScale={4} minimumZoomScale={1} centerContent contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }}>
            <Pressable accessibilityLabel={label} onPress={() => setViewing(false)}>
              <Image source={{ uri: source }} resizeMode="contain" style={{ width: "100%", aspectRatio: ratio }} />
            </Pressable>
          </ScrollView>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={12} onPress={() => setViewing(false)} style={styles.viewerClose}>
            <SymbolView name="xmark" size={18} weight="semibold" tintColor="#FFFFFF" />
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const servedPicture = (path: string) => path.startsWith("/api/attachments/");

/** The pictures and files a message carries; files open on the computer, which keeps them. */
function Media({ message, tagged = [], threadId }: { message: WireMessage; tagged?: Tagged[]; threadId?: string }) {
  const theme = useTheme();
  const from = threadId ? { threadId, messageId: message.id } : undefined;
  const attachments: Array<{ kind: string; path: string; name?: string }> = [...(message.attachments ?? []), ...tagged];
  const pictures = attachments.filter((item) => item.kind === "image" && (servedPicture(item.path) || from));
  const files = attachments.filter((item) => !pictures.includes(item));
  const screen = message.png
    ? { uri: `data:${message.mime ?? "image/png"};base64,${message.png}` }
    : message.hasImage && threadId
      ? { path: `/api/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(message.id)}/image` }
      : null;
  if (!pictures.length && !files.length && !screen) return null;
  return (
    <View style={styles.media}>
      {screen ? <ChatImage {...screen} name="Screen" /> : null}
      {pictures.map((item) => <ChatImage key={item.path} path={item.path} from={servedPicture(item.path) ? undefined : from} name={item.name} />)}
      {files.map((item) => (
        <View key={item.path} style={[styles.file, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <SymbolView name={item.kind === "audio" ? "waveform" : "doc"} size={18} tintColor={theme.muted} />
          <View style={{ flexShrink: 1 }}>
            <Text numberOfLines={1} style={[type.subhead, { color: theme.text }]}>{item.kind === "audio" ? "Voice note" : item.name || "File"}</Text>
            <Text style={[type.caption, { color: theme.faint }]}>Open it on the computer</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

/** A password or sign-in request: the phone shows it and where to answer, and never takes the secret itself. */
export function HandoffCard({ message }: { message: WireMessage }) {
  const theme = useTheme();
  const kind = handoffOpen(message);
  const { title, reason, settled } = handoffText(message);
  const secret = !!message.secret;
  return (
    <View style={[styles.card, { backgroundColor: theme.surface }]}>
      <View style={styles.cardLabel}>
        <SymbolView name={secret ? "key" : "person.badge.key"} size={13} tintColor={kind ? theme.needs : theme.faint} />
        <Text style={[type.footnote, { color: kind ? theme.needs : theme.faint, fontWeight: "600" }]}>{secret ? "Password" : message.signIn?.instruction ? "Your turn" : "Sign-in"}</Text>
      </View>
      <Text style={[type.headline, { color: theme.text }]}>{title}</Text>
      {reason ? <Text style={[type.subhead, { color: theme.muted }]}>{reason}</Text> : null}
      <Text style={[type.footnote, { color: theme.muted }]}>
        {settled ?? (secret ? "Enter it on the computer. FTbot never asks for passwords on the phone." : "Finish this on the computer, in the bot's browser.")}
      </Text>
    </View>
  );
}

export function MessageBubble({ message, threadId, onAnswer, onPress, actions }: { message: WireMessage; threadId?: string; onAnswer?(answer: string): Promise<void>; onPress?(ref: string, values?: WidgetValues, other?: WidgetOther): Promise<void>; actions?: MessageActions }) {
  const theme = useTheme();
  if (message.kind === "widget" && message.widget?.root) return <WidgetView key={message.widget.rev ?? 0} message={message} onPress={onPress} />;
  if (message.secret || message.signIn) {
    return (
      <View style={{ paddingHorizontal: 12, paddingVertical: 6 }}>
        <HandoffCard message={message} />
      </View>
    );
  }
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
  const raw = messageText(message);
  const { text, tagged } = raw === null ? { text: null, tagged: [] } : splitAttachmentTags(raw);
  const mine = message.role === "user";
  if (text === null || !text.trim()) {
    if (!files && !tagged.length && !message.png && !message.hasImage) return null;
    return (
      <View style={[styles.row, mine ? styles.mine : styles.theirs]}>
        <Media message={message} tagged={tagged} threadId={threadId} />
        <Reactions message={message} mine={mine} onToggle={actions?.react} />
      </View>
    );
  }
  return (
    <View style={[styles.row, mine ? styles.mine : styles.theirs]}>
      <Media message={message} tagged={tagged} threadId={threadId} />
      <MessageMenu message={message} text={text} actions={actions}>
        <View style={[styles.bubble, { maxWidth: "100%", backgroundColor: mine ? theme.userBubble : theme.botBubble }]}>
          <Rich text={text} mine={mine} />
        </View>
      </MessageMenu>
      <Reactions message={message} mine={mine} onToggle={actions?.react} />
    </View>
  );
}

export function TimeLine({ at, day }: { at: number; day: boolean }) {
  const theme = useTheme();
  return <Text style={[type.caption, styles.divider, { color: theme.faint, fontWeight: day ? "600" : "400" }]}>{dividerTime(at, day)}</Text>;
}

export function UnreadLine() {
  const theme = useTheme();
  return (
    <View style={styles.unreadLine} accessibilityRole="header">
      <View style={[styles.rule, { backgroundColor: theme.unread }]} />
      <Text style={[type.caption, { color: theme.unread, fontWeight: "600" }]}>New messages</Text>
      <View style={[styles.rule, { backgroundColor: theme.unread }]} />
    </View>
  );
}

/** The line under a bot's last message while it has a turn running. */
export function WorkingRow({ bot, step }: { bot: AvatarBot; step?: string | null }) {
  const theme = useTheme();
  return (
    <View style={styles.working} accessibilityLabel={`${bot.name} is working`}>
      <BotAvatar bot={bot} size={26} working />
      <Text numberOfLines={1} style={[type.footnote, { color: theme.muted, flex: 1 }]}>{step ? `${step}…` : t("Working…")}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  card: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, gap: 6 },
  cardLabel: { flexDirection: "row", alignItems: "center", gap: 5 },
  option: { minHeight: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8, paddingHorizontal: 16 },
  row: { paddingHorizontal: 12, paddingVertical: 3 },
  mine: { alignItems: "flex-end" },
  theirs: { alignItems: "flex-start" },
  menuBox: { maxWidth: "86%" },
  bubble: { maxWidth: "86%", borderRadius: 20, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 2 },
  reply: { paddingHorizontal: 16, paddingVertical: 6 },
  work: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 3 },
  media: { gap: 6, marginBottom: 4, maxWidth: "86%" },
  image: { width: IMAGE_WIDTH, borderRadius: 16 },
  imagePending: { alignItems: "center", justifyContent: "center" },
  file: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  viewer: { flex: 1, backgroundColor: "#000000" },
  viewerClose: { position: "absolute", top: 58, right: 18, width: 36, height: 36, borderRadius: 18, backgroundColor: "#FFFFFF33", alignItems: "center", justifyContent: "center" },
  reactions: { flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 4 },
  reaction: { flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 7, height: 26, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth },
  outgoing: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "92%" },
  divider: { textAlign: "center", paddingTop: 14, paddingBottom: 6 },
  unreadLine: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 10 },
  rule: { flex: 1, height: StyleSheet.hairlineWidth * 2 },
  working: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
});
