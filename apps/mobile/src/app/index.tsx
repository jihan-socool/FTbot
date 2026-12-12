import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState, type ReactNode } from "react";
import { ActionSheetIOS, ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { botStatus, botWorking, groupMembers, groupWorking, homeChannels, homeSections, lastLine, needsYou as waitingOnYou, threadLastLine, type Model, type WireBot, type WireGroup } from "../lib/model.ts";
import { useFtbot } from "../state/ftbot.tsx";
import { BotAvatar, ConnectionBanner } from "../ui/components.tsx";
import { GlassPill } from "../ui/glass.tsx";
import { useTheme } from "../ui/theme.ts";
import { rowTime } from "../ui/time.ts";
import { t } from "../ui/i18n.ts";

// Row and header geometry follow Rakazo's inbox (https://github.com/elie222/rakazo, Apache-2.0).
export const ROW_AVATAR_SIZE = 62;

function preview(model: Model, bot: WireBot): string {
  const line = lastLine(model, bot);
  if (line) return line.mine ? t("You: {text}", { text: line.text }) : line.text;
  return bot.title || bot.description || "";
}

function HeaderButton({ label, onPress, children }: { label: string; onPress(): void; children: ReactNode }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4} style={({ pressed }) => [styles.headerButton, pressed && { opacity: 0.55 }]}>
      {children}
    </Pressable>
  );
}

function BotRow({ bot, model, main, onPress, onLongPress }: { bot: WireBot; model: Model; main: boolean; onPress(): void; onLongPress(): void }) {
  const theme = useTheme();
  const status = botStatus(bot);
  const line = lastLine(model, bot);
  const tone = status.tone === "needs" ? theme.needs : status.tone === "working" ? theme.working : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${bot.name}${main ? ", main bot" : ""}${bot.unread ? ", unread" : ""}`}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.55 }]}
    >
      <BotAvatar bot={bot} size={ROW_AVATAR_SIZE} working={botWorking(bot)} />
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text numberOfLines={1} style={[styles.name, { color: theme.text, fontWeight: bot.unread ? "700" : "500" }]}>{bot.name}</Text>
          {main || bot.pinned ? <SymbolView name="pin.fill" size={11} tintColor={theme.faint} /> : null}
          <View style={{ flex: 1 }} />
          <Text style={[styles.time, { color: theme.faint }]}>{rowTime(line?.at)}</Text>
        </View>
        <View style={styles.rowTop}>
          {tone ? (
            <Text numberOfLines={1} style={[styles.preview, { color: tone, flex: 1, fontWeight: "600" }]}>{status.label}</Text>
          ) : (
            <Text numberOfLines={1} style={[styles.preview, { color: bot.unread ? theme.text : theme.muted, flex: 1, fontWeight: bot.unread ? "600" : "400" }]}>{preview(model, bot)}</Text>
          )}
          {bot.unread ? <View style={[styles.unread, { backgroundColor: theme.unread }]} /> : null}
        </View>
      </View>
    </Pressable>
  );
}

function ChannelRow({ group, model, onPress }: { group: WireGroup; model: Model; onPress(): void }) {
  const theme = useTheme();
  const line = threadLastLine(model, group.threadId);
  const members = groupMembers(model, group);
  const working = groupWorking(group);
  const speaker = members.find((bot) => bot.id === group.busyBotId);
  const preview = line ? `${line.mine ? "You" : line.from ?? ""}${line.mine || line.from ? ": " : ""}${line.text}` : members.map((bot) => bot.name).join(", ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${group.name}, channel${group.unread ? ", unread" : ""}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.55 }]}
    >
      <View style={[styles.channelIcon, { width: ROW_AVATAR_SIZE, height: ROW_AVATAR_SIZE, backgroundColor: theme.surface }]}>
        {members.slice(0, 2).map((bot, index) => (
          <View key={bot.id} style={index ? styles.channelBack : styles.channelFront}>
            <BotAvatar bot={bot} size={ROW_AVATAR_SIZE * 0.55} />
          </View>
        ))}
      </View>
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <SymbolView name="number" size={13} tintColor={theme.faint} />
          <Text numberOfLines={1} style={[styles.name, { color: theme.text, fontWeight: group.unread ? "700" : "500" }]}>{group.name}</Text>
          <View style={{ flex: 1 }} />
          <Text style={[styles.time, { color: theme.faint }]}>{rowTime(line?.at)}</Text>
        </View>
        <View style={styles.rowTop}>
          {working ? (
            <Text numberOfLines={1} style={[styles.preview, { color: theme.working, flex: 1, fontWeight: "600" }]}>{speaker ? `${speaker.name} is working` : t("Working")}</Text>
          ) : (
            <Text numberOfLines={1} style={[styles.preview, { color: group.unread ? theme.text : theme.muted, flex: 1, fontWeight: group.unread ? "600" : "400" }]}>{preview}</Text>
          )}
          {group.unread ? <View style={[styles.unread, { backgroundColor: theme.unread }]} /> : null}
        </View>
      </View>
    </Pressable>
  );
}

type HomeItem = { kind: "bot"; bot: WireBot } | { kind: "channels" } | { kind: "group"; group: WireGroup };

function SwipeAction({ label, symbol, color, onPress }: { label: string; symbol: "envelope.open.fill" | "envelope.badge.fill" | "pin.fill" | "pin.slash.fill"; color: string; onPress(): void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={[styles.swipeAction, { backgroundColor: color }]}>
      <SymbolView name={symbol} size={20} tintColor="#FFFFFF" />
      <Text style={styles.swipeLabel}>{label}</Text>
    </Pressable>
  );
}

/** Rakazo's inbox swipes (https://github.com/elie222/rakazo, Apache-2.0): read or unread from the left, pin from the right. */
function SwipeRow({ bot, main, connected, onRead, onUnread, onPin, children }: { bot: WireBot; main: boolean; connected: boolean; onRead(): void; onUnread(): void; onPin(pinned: boolean): void; children: ReactNode }) {
  const theme = useTheme();
  const done = (methods: SwipeableMethods, run: () => void) => () => {
    methods.close();
    run();
  };
  return (
    <Swipeable
      enabled={connected}
      friction={1.6}
      leftThreshold={56}
      rightThreshold={56}
      overshootLeft={false}
      overshootRight={false}
      renderLeftActions={(_progress, _translation, methods) => (
        bot.unread
          ? <SwipeAction label={t("Read")} symbol="envelope.open.fill" color={theme.unread} onPress={done(methods, onRead)} />
          : <SwipeAction label={t("Unread")} symbol="envelope.badge.fill" color={theme.unread} onPress={done(methods, onUnread)} />
      )}
      renderRightActions={main ? undefined : (_progress, _translation, methods) => (
        <SwipeAction label={bot.pinned ? t("Unpin") : t("Pin")} symbol={bot.pinned ? "pin.slash.fill" : "pin.fill"} color="#F09A37" onPress={done(methods, () => onPin(!bot.pinned))} />
      )}
    >
      <View style={{ backgroundColor: theme.background }}>{children}</View>
    </Swipeable>
  );
}

export default function BotsScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { pairing, status, model, error, refresh, retry, markAllRead, markUnread, setPinned, stop, createBot } = useFtbot();
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [barHeight, setBarHeight] = useState(0);
  const { main, team } = homeSections(model);
  const everyBot = main ? [main, ...team] : team;
  const needle = query.trim().toLowerCase();
  const bots = needle
    ? everyBot.filter((bot) => [bot.name, bot.title, bot.description, lastLine(model, bot)?.text].some((text) => text?.toLowerCase().includes(needle)))
    : everyBot;
  const channels = homeChannels(model).filter((group) => !needle || [group.name, threadLastLine(model, group.threadId)?.text].some((text) => text?.toLowerCase().includes(needle)));
  const items: HomeItem[] = [
    ...bots.map((bot) => ({ kind: "bot" as const, bot })),
    ...(channels.length ? [{ kind: "channels" as const }, ...channels.map((group) => ({ kind: "group" as const, group }))] : []),
  ];
  const { count: needsYou, first: firstNeed } = waitingOnYou(model);
  const connected = status?.kind === "open";
  const makeBot = () => {
    Alert.prompt("New bot", t("Name it, or leave it empty for the computer's default."), [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Create"),
        onPress: (name?: string) => {
          createBot(name?.trim() || undefined)
            .then((botId) => router.push({ pathname: "/chat/[botId]", params: { botId } }))
            .catch((cause: unknown) => Alert.alert("Could not make the bot", cause instanceof Error ? cause.message : String(cause)));
        },
      },
    ], "plain-text");
  };
  const makeNew = () => {
    ActionSheetIOS.showActionSheetWithOptions(
      { options: [t("New bot"), t("New channel"), t("Cancel")], cancelButtonIndex: 2 },
      (index) => {
        if (index === 0) makeBot();
        else if (index === 1) router.push("/group/new");
      },
    );
  };
  const open = (bot: WireBot) => router.push({ pathname: "/chat/[botId]", params: { botId: bot.id } });
  const pin = (bot: WireBot, pinned: boolean) => {
    setPinned(bot, pinned).catch((cause: unknown) => Alert.alert(pinned ? t("Not pinned") : t("Not unpinned"), cause instanceof Error ? cause.message : String(cause)));
  };
  const actions = (bot: WireBot) => {
    const choices: Array<{ label: string; run(): void; destructive?: boolean }> = [{ label: t("Open chat"), run: () => open(bot) }];
    if (connected) choices.push({ label: t("Routines"), run: () => router.push({ pathname: "/routines", params: { botId: bot.id } }) });
    if (bot.unread) choices.push({ label: t("Mark as read"), run: () => markAllRead(bot) });
    else if (connected) choices.push({ label: t("Mark as unread"), run: () => markUnread(bot) });
    if (connected && bot !== main) choices.push({ label: bot.pinned ? t("Unpin") : t("Pin"), run: () => pin(bot, !bot.pinned) });
    if (connected && botWorking(bot)) choices.push({ label: t("Stop current task"), destructive: true, run: () => void stop(bot).catch(() => {}) });
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: bot.name,
        options: [...choices.map((choice) => choice.label), t("Cancel")],
        cancelButtonIndex: choices.length,
        destructiveButtonIndex: choices.findIndex((choice) => choice.destructive),
      },
      (index) => choices[index]?.run(),
    );
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.background }} behavior="padding">
      <View style={[styles.header, { paddingTop: Math.max(insets.top, 20) + 8 }]}>
        <View style={[styles.headerCircle, { backgroundColor: theme.surface }]}>
          <HeaderButton label={t("Settings")} onPress={() => router.push("/settings")}>
            <SymbolView name="gearshape" size={19} tintColor={theme.text} />
          </HeaderButton>
        </View>
        <View style={styles.computer}>
          <View style={[styles.dot, { backgroundColor: connected ? theme.ok : theme.faint }]} />
          <Text numberOfLines={1} style={[styles.time, { color: theme.muted, flexShrink: 1 }]}>{pairing?.name ?? "FTbot"}</Text>
        </View>
        <View style={styles.headerEnd}>
          {connected ? (
            <View style={[styles.headerCircle, { backgroundColor: theme.surface }]}>
              <HeaderButton label={t("New bot or channel")} onPress={makeNew}>
                <SymbolView name="plus" size={18} tintColor={theme.text} />
              </HeaderButton>
            </View>
          ) : null}
          <View style={[styles.headerCircle, { backgroundColor: theme.surface }]}>
            <HeaderButton label={needsYou ? t("Needs you, {n}", { n: needsYou }) : t("Needs you")} onPress={() => router.push("/inbox")}>
            <SymbolView name={needsYou ? "bell.badge" : "bell"} size={18} tintColor={theme.text} />
          </HeaderButton>
          {needsYou ? (
            <View pointerEvents="none" style={[styles.badge, { backgroundColor: theme.danger, borderColor: theme.background }]}>
              <Text style={styles.badgeText}>{needsYou}</Text>
            </View>
          ) : null}
          </View>
        </View>
      </View>
      <ConnectionBanner status={status} onRetry={retry} />
      {error && connected && model.synced ? <Text style={[styles.time, styles.error, { color: theme.danger }]}>{error}</Text> : null}
      <View style={{ flex: 1 }}>
      <FlatList
        data={items}
        keyExtractor={(item) => (item.kind === "bot" ? item.bot.id : item.kind === "group" ? `group:${item.group.id}` : "channels")}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 16 + barHeight }}
        scrollIndicatorInsets={{ bottom: barHeight }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} />}
        ListFooterComponent={needle && connected ? (
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: "/search", params: { q: query.trim() } })} style={styles.searchMessages}>
            <SymbolView name="text.magnifyingglass" size={16} tintColor={theme.unread} />
            <Text style={[styles.preview, { color: theme.unread }]} numberOfLines={1}>{t("Search messages for “{q}”", { q: query.trim() })}</Text>
          </Pressable>
        ) : undefined}
        ListHeaderComponent={!needle && needsYou ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("Needs you, {n}", { n: needsYou })} onPress={() => router.push("/inbox")} style={({ pressed }) => [styles.needs, { backgroundColor: theme.surface }, pressed && { opacity: 0.55 }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.preview, { color: theme.needs, fontWeight: "600" }]}>{t("Needs you · {n}", { n: needsYou })}</Text>
              {firstNeed ? <Text numberOfLines={1} style={[styles.preview, { color: theme.muted }]}>{firstNeed}</Text> : null}
            </View>
            <SymbolView name="chevron.right" size={13} tintColor={theme.faint} />
          </Pressable>
        ) : undefined}
        ListEmptyComponent={
          needle ? (
            <Text style={[styles.preview, styles.empty, { color: theme.muted }]}>{t("Nothing matches “{q}”.", { q: query.trim() })}</Text>
          ) : !model.synced && error ? (
            <View style={styles.emptyBox}>
              <Text style={[styles.preview, { color: theme.muted, textAlign: "center" }]}>{t("Couldn't load your bots. {reason}", { reason: error })}</Text>
              <Pressable accessibilityRole="button" onPress={() => void refresh()} hitSlop={10}>
                <Text style={[styles.preview, { color: theme.accent, fontWeight: "600" }]}>{t("Try again")}</Text>
              </Pressable>
            </View>
          ) : !model.synced ? (
            connected ? (
              <View style={styles.emptyBox}>
                <ActivityIndicator color={theme.muted} />
                <Text style={[styles.preview, { color: theme.muted }]}>{t("Loading your bots…")}</Text>
              </View>
            ) : undefined
          ) : connected ? (
            <Text style={[styles.preview, styles.empty, { color: theme.muted }]}>{t("No bots yet. Tap + to make one.")}</Text>
          ) : undefined
        }
        renderItem={({ item }) => item.kind === "channels" ? (
          <Text style={[styles.sectionTitle, { color: theme.muted }]}>{t("Channels")}</Text>
        ) : item.kind === "group" ? (
          <ChannelRow group={item.group} model={model} onPress={() => router.push({ pathname: "/group/[groupId]", params: { groupId: item.group.id } })} />
        ) : ((bot: WireBot) => (
          <SwipeRow bot={bot} main={bot === main} connected={connected} onRead={() => markAllRead(bot)} onUnread={() => markUnread(bot)} onPin={(pinned) => pin(bot, pinned)}>
            <BotRow bot={bot} model={model} main={bot === main} onPress={() => open(bot)} onLongPress={() => actions(bot)} />
          </SwipeRow>
        ))(item.bot)}
      />
      <View style={[styles.searchBar, { paddingBottom: Math.max(insets.bottom, 8) }]} onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)}>
        <GlassPill style={styles.search}>
          <SymbolView name="magnifyingglass" size={16} tintColor={theme.muted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={t("Search")}
            placeholderTextColor={theme.muted}
            returnKeyType="search"
            autoCorrect={false}
            clearButtonMode="while-editing"
            accessibilityLabel={t("Search bots and channels")}
            style={[styles.searchInput, { color: theme.text }]}
          />
        </GlassPill>
      </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: 16, paddingBottom: 10 },
  headerEnd: { flexDirection: "row", gap: 8 },
  headerCircle: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  headerButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  computer: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  badge: { position: "absolute", top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, borderWidth: 2, paddingHorizontal: 4, alignItems: "center", justifyContent: "center" },
  badgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "700" },
  row: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 10, gap: 12 },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { flexShrink: 1, fontSize: 16, lineHeight: 21 },
  time: { fontSize: 14, lineHeight: 18 },
  preview: { fontSize: 15, lineHeight: 19 },
  unread: { width: 8, height: 8, borderRadius: 4 },
  sectionTitle: { fontSize: 13, lineHeight: 18, fontWeight: "600", textTransform: "uppercase", paddingHorizontal: 16, paddingTop: 18, paddingBottom: 4 },
  channelIcon: { borderRadius: 18 },
  channelFront: { position: "absolute", left: 2, top: 2, zIndex: 1 },
  channelBack: { position: "absolute", right: 2, bottom: 2 },
  empty: { textAlign: "center", padding: 32 },
  emptyBox: { alignItems: "center", gap: 10, padding: 32 },
  needs: { flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: 16, marginTop: 4, marginBottom: 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14 },
  swipeAction: { width: 84, alignItems: "center", justifyContent: "center", gap: 4 },
  swipeLabel: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  error: { paddingHorizontal: 20, paddingBottom: 8 },
  searchMessages: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 20, paddingVertical: 14 },
  searchBar: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 6 },
  search: { flexDirection: "row", alignItems: "center", gap: 8, height: 44, borderRadius: 22, paddingHorizontal: 14 },
  searchInput: { flex: 1, fontSize: 17, height: 44 },
});
