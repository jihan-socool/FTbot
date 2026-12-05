import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useState, type ReactNode } from "react";
import {
  ActionSheetIOS,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  botStatus,
  botWorking,
  homeSections,
  lastLine,
  openAsks,
  type Model,
  type WireBot,
} from "../lib/model.ts";
import { useFtbot } from "../state/ftbot.tsx";
import { BotAvatar, ConnectionBanner } from "../ui/components.tsx";
import { useTheme } from "../ui/theme.ts";
import { rowTime } from "../ui/time.ts";

// Row and header geometry follow Rakazo's inbox (https://github.com/elie222/rakazo, Apache-2.0).
export const ROW_AVATAR_SIZE = 62;

function preview(model: Model, bot: WireBot): string {
  const line = lastLine(model, bot);
  if (line) return line.mine ? `You: ${line.text}` : line.text;
  return bot.title || bot.description || "";
}

function HeaderButton({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress(): void;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        styles.headerButton,
        pressed && { opacity: 0.55 },
      ]}
    >
      {children}
    </Pressable>
  );
}

function BotRow({
  bot,
  model,
  main,
  onPress,
  onLongPress,
}: {
  bot: WireBot;
  model: Model;
  main: boolean;
  onPress(): void;
  onLongPress(): void;
}) {
  const theme = useTheme();
  const status = botStatus(bot);
  const line = lastLine(model, bot);
  const tone =
    status.tone === "needs"
      ? theme.needs
      : status.tone === "working"
        ? theme.working
        : null;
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
          <Text
            numberOfLines={1}
            style={[
              styles.name,
              { color: theme.text, fontWeight: bot.unread ? "700" : "500" },
            ]}
          >
            {bot.name}
          </Text>
          {main ? (
            <SymbolView name="pin.fill" size={11} tintColor={theme.faint} />
          ) : null}
          <View style={{ flex: 1 }} />
          <Text style={[styles.time, { color: theme.faint }]}>
            {rowTime(line?.at)}
          </Text>
        </View>
        <View style={styles.rowTop}>
          {tone ? (
            <Text
              numberOfLines={1}
              style={[
                styles.preview,
                { color: tone, flex: 1, fontWeight: "600" },
              ]}
            >
              {status.label}
            </Text>
          ) : (
            <Text
              numberOfLines={1}
              style={[
                styles.preview,
                {
                  color: bot.unread ? theme.text : theme.muted,
                  flex: 1,
                  fontWeight: bot.unread ? "600" : "400",
                },
              ]}
            >
              {preview(model, bot)}
            </Text>
          )}
          {bot.unread ? (
            <View style={[styles.unread, { backgroundColor: theme.unread }]} />
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

export default function BotsScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const {
    pairing,
    status,
    model,
    error,
    refresh,
    retry,
    markAllRead,
    stop,
    createBot,
  } = useFtbot();
  const [refreshing, setRefreshing] = useState(false);
  const { main, team } = homeSections(model);
  const bots = main ? [main, ...team] : team;
  const { asks, waiting } = openAsks(model);
  const needsYou = asks.length + waiting.length;
  const connected = status?.kind === "open";
  const makeBot = () => {
    Alert.prompt(
      "New bot",
      "Name it, or leave it empty for the computer's default.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Create",
          onPress: (name?: string) => {
            createBot(name?.trim() || undefined)
              .then((botId) =>
                router.push({ pathname: "/chat/[botId]", params: { botId } }),
              )
              .catch((cause: unknown) =>
                Alert.alert(
                  "Could not make the bot",
                  cause instanceof Error ? cause.message : String(cause),
                ),
              );
          },
        },
      ],
      "plain-text",
    );
  };
  const open = (bot: WireBot) =>
    router.push({ pathname: "/chat/[botId]", params: { botId: bot.id } });
  const actions = (bot: WireBot) => {
    const choices: Array<{
      label: string;
      run(): void;
      destructive?: boolean;
    }> = [{ label: "Open chat", run: () => open(bot) }];
    if (bot.unread)
      choices.push({ label: "Mark as read", run: () => markAllRead(bot) });
    if (connected && botWorking(bot))
      choices.push({
        label: "Stop current task",
        destructive: true,
        run: () => void stop(bot).catch(() => {}),
      });
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: bot.name,
        options: [...choices.map((choice) => choice.label), "Cancel"],
        cancelButtonIndex: choices.length,
        destructiveButtonIndex: choices.findIndex(
          (choice) => choice.destructive,
        ),
      },
      (index) => choices[index]?.run(),
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <View
        style={[styles.header, { paddingTop: Math.max(insets.top, 20) + 8 }]}
      >
        <View style={[styles.headerCircle, { backgroundColor: theme.surface }]}>
          <HeaderButton
            label="Settings"
            onPress={() => router.push("/settings")}
          >
            <SymbolView name="gearshape" size={19} tintColor={theme.text} />
          </HeaderButton>
        </View>
        <View style={styles.computer}>
          <View
            style={[
              styles.dot,
              { backgroundColor: connected ? theme.ok : theme.faint },
            ]}
          />
          <Text
            numberOfLines={1}
            style={[styles.time, { color: theme.muted, flexShrink: 1 }]}
          >
            {pairing?.name ?? "FTbot"}
          </Text>
        </View>
        <View style={styles.headerEnd}>
          {connected ? (
            <View
              style={[styles.headerCircle, { backgroundColor: theme.surface }]}
            >
              <HeaderButton label="New bot" onPress={makeBot}>
                <SymbolView name="plus" size={18} tintColor={theme.text} />
              </HeaderButton>
            </View>
          ) : null}
          <View
            style={[styles.headerCircle, { backgroundColor: theme.surface }]}
          >
            <HeaderButton
              label={needsYou ? `Needs you, ${needsYou}` : "Needs you"}
              onPress={() => router.push("/inbox")}
            >
              <SymbolView
                name={needsYou ? "bell.badge" : "bell"}
                size={18}
                tintColor={theme.text}
              />
            </HeaderButton>
            {needsYou ? (
              <View
                pointerEvents="none"
                style={[
                  styles.badge,
                  {
                    backgroundColor: theme.danger,
                    borderColor: theme.background,
                  },
                ]}
              >
                <Text style={styles.badgeText}>{needsYou}</Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>
      <ConnectionBanner status={status} onRetry={retry} />
      {error && connected ? (
        <Text style={[styles.time, styles.error, { color: theme.danger }]}>
          {error}
        </Text>
      ) : null}
      <FlatList
        data={bots}
        keyExtractor={(bot) => bot.id}
        contentContainerStyle={{ paddingBottom: insets.bottom + 32 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await refresh();
              setRefreshing(false);
            }}
          />
        }
        ListEmptyComponent={
          connected ? (
            <Text
              style={[styles.preview, styles.empty, { color: theme.muted }]}
            >
              No bots yet. Make one in FTbot on the computer.
            </Text>
          ) : undefined
        }
        renderItem={({ item: bot }) => (
          <BotRow
            bot={bot}
            model={model}
            main={bot === main}
            onPress={() => open(bot)}
            onLongPress={() => actions(bot)}
          />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  headerEnd: { flexDirection: "row", gap: 8 },
  headerCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  headerButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  computer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  badge: {
    position: "absolute",
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "700" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
  },
  rowBody: { flex: 1, minWidth: 0, gap: 2 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { flexShrink: 1, fontSize: 16, lineHeight: 21 },
  time: { fontSize: 14, lineHeight: 18 },
  preview: { fontSize: 15, lineHeight: 19 },
  unread: { width: 8, height: 8, borderRadius: 4 },
  empty: { textAlign: "center", padding: 32 },
  error: { paddingHorizontal: 20, paddingBottom: 8 },
});
