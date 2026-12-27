import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef, useState } from "react";
import type { ViewInstance } from "react-native";
import {
  AccessibilityInfo,
  FlatList,
  Keyboard,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import type { PairedBot } from "../../lib/ftbot/roster";
import { mainBot } from "../../lib/ftbot/roster";
import { useComputerLink } from "../../lib/home/computer-link";
import { useHomePalette } from "../../lib/home/palette";
import { usePairedBots } from "../../lib/home/roster-query";
import { useDateLocale } from "../../lib/i18n/i18n";
import { formatThreadTime } from "../../lib/inbox/inbox";
import { BotAvatar } from "../bots/bot-avatar";
import { NativeSymbol } from "../native/native-symbol";
import { LoadFailure } from "../ui/load-failure";
import { LoadingIndicator } from "../ui/loading-indicator";

const OPEN_MS = 300;

export function AssistantsDrawer({
  open,
  onClose,
  onShowChats,
}: {
  open: boolean;
  onClose: () => void;
  onShowChats: () => void;
}) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const width = Math.min(windowWidth * 0.88, 420);
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);
  const typing = useRef<ReturnType<typeof TextInput.State.currentlyFocusedInput>>(null);
  const after = useRef<(() => void) | null>(null);
  const heading = useRef<ViewInstance>(null);

  const finish = () => {
    setShown(false);
    const next = after.current;
    after.current = null;
    if (next) next();
    else typing.current?.focus();
    typing.current = null;
  };

  useEffect(() => {
    if (!shown) return;
    if (open) {
      typing.current = TextInput.State.currentlyFocusedInput();
      Keyboard.dismiss();
      drag.value = 0;
    }
    const target = open ? 1 : 0;
    if (reduced) {
      progress.value = target;
      if (!open) finish();
      return;
    }
    progress.value = withTiming(target, { duration: OPEN_MS }, (done) => {
      if (done && target === 0) scheduleOnRN(finish);
    });
  }, [open, shown, reduced]);

  const swipe = Gesture.Pan()
    .activeOffsetX(12)
    .failOffsetY([-14, 14])
    .onUpdate((event) => {
      drag.value = Math.max(0, event.translationX);
    })
    .onEnd((event) => {
      if (event.translationX > width * 0.3 || event.velocityX > 700) scheduleOnRN(onClose);
      else drag.value = withTiming(0, { duration: 160 });
    });
  const panel = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.min(width, (1 - progress.value) * width + drag.value) }],
  }));
  const scrim = useAnimatedStyle(() => ({ opacity: progress.value * (1 - drag.value / width) }));

  if (!shown) return null;
  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      supportedOrientations={["portrait", "landscape"]}
      onRequestClose={onClose}
      onShow={() => {
        if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
      }}
    >
      <GestureHandlerRootView style={styles.root}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: palette.scrim }, scrim]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t`Close assistants`}
            style={styles.root}
            onPress={onClose}
          />
        </Animated.View>
        <GestureDetector gesture={swipe}>
          <Animated.View
            accessibilityViewIsModal
            onAccessibilityEscape={onClose}
            style={[
              styles.panel,
              { width, paddingTop: insets.top, backgroundColor: palette.tokens.background, borderColor: palette.tokens.border },
              panel,
            ]}
          >
            <Assistants headingRef={heading} bottomInset={insets.bottom} live={open} onClose={onClose}
              onShowChats={() => {
                after.current = onShowChats;
                onClose();
              }}
            />
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

function Assistants({
  headingRef,
  bottomInset,
  live,
  onClose,
  onShowChats,
}: {
  headingRef: React.RefObject<ViewInstance | null>;
  bottomInset: number;
  live: boolean;
  onClose: () => void;
  onShowChats: () => void;
}) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const { tokens } = palette;
  const link = useComputerLink();
  const { bots, error, refetch } = usePairedBots(live);
  const main = mainBot(bots ?? []);
  const others = (bots ?? []).filter((bot) => bot.id !== main?.id);
  const count = others.length;
  return (
    <>
      <View style={[styles.header, { borderColor: tokens.border }]}>
        <View ref={headingRef} accessible accessibilityRole="header" style={styles.fill}>
          <Text style={[styles.title, { color: tokens.foreground }]}>{t`My assistants`}</Text>
          <Text style={[styles.subtitle, { color: tokens.mutedForeground }]}>
            {link.online ? t`Assistants: ${count} · status and latest replies` : t`${link.label} · last known status`}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t`Close`}
          onPress={onClose}
          style={[styles.close, { backgroundColor: palette.soft }]}
        >
          <NativeSymbol ios="xmark" android="close" size={16} color={tokens.foreground} />
        </Pressable>
      </View>
      <FlatList
        data={others}
        keyExtractor={(bot) => bot.id}
        contentContainerStyle={[styles.list, { paddingBottom: bottomInset + 20 }]}
        renderItem={({ item }) => <AssistantRow bot={item} stale={!link.online} />}
        ListEmptyComponent={
          bots ? (
            <Text style={[styles.empty, { color: tokens.mutedForeground }]}>{t`No other assistants yet.`}</Text>
          ) : error ? (
            <LoadFailure message={error.message} onRetry={() => void refetch()} style={styles.empty} />
          ) : (
            <LoadingIndicator />
          )
        }
        ListFooterComponent={
          <Pressable accessibilityRole="button" onPress={onShowChats} style={styles.allChats}>
            <Text style={{ color: palette.accent, fontSize: 15 }}>{t`All conversations`}</Text>
            <NativeSymbol ios="chevron.right" android="chevron-forward" size={12} color={palette.accent} />
          </Pressable>
        }
      />
    </>
  );
}

function AssistantRow({ bot, stale }: { bot: PairedBot; stale: boolean }) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const locale = useDateLocale();
  const { tokens } = palette;
  const state =
    bot.status === "waiting_input"
      ? { label: t`Waiting for you`, color: palette.waiting }
      : bot.status === "running"
        ? { label: t`Working`, color: palette.accent }
        : { label: t`Idle`, color: tokens.mutedForeground };
  const reply = bot.lastReply?.text ?? t`No reply to show yet.`;
  const time = bot.lastReply ? formatThreadTime(new Date(bot.lastReply.at).toISOString(), new Date(), locale) : null;
  return (
    <View
      accessible
      accessibilityLabel={[bot.name, state.label, reply, time].filter(Boolean).join(", ")}
      style={[styles.row, { borderColor: tokens.border }]}
    >
      <BotAvatar color={bot.color} identity={bot.id} size={38} status={stale ? undefined : bot.status} />
      <View style={styles.fill}>
        <View style={styles.nameLine}>
          <Text numberOfLines={1} style={[styles.name, { color: tokens.foreground }]}>
            {bot.name}
          </Text>
          <View style={[styles.state, stale && { opacity: 0.55 }]}>
            <View style={[styles.dot, { backgroundColor: state.color }]} />
            <Text style={[styles.stateLabel, { color: state.color }]}>{state.label}</Text>
          </View>
        </View>
        <Text numberOfLines={3} style={[styles.reply, { color: tokens.mutedForeground }]}>
          {reply}
        </Text>
        {time ? <Text style={[styles.time, { color: tokens.mutedForeground }]}>{time}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  fill: { flex: 1, minWidth: 0 },
  panel: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    borderTopLeftRadius: 25,
    borderBottomLeftRadius: 25,
    borderStartWidth: StyleSheet.hairlineWidth,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingStart: 20,
    paddingEnd: 16,
    paddingTop: 16,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 20, lineHeight: 26, fontWeight: "600" },
  subtitle: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  close: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  list: { paddingHorizontal: 18 },
  row: { flexDirection: "row", gap: 12, paddingVertical: 15, borderBottomWidth: StyleSheet.hairlineWidth },
  nameLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  name: { flexShrink: 1, fontSize: 16, lineHeight: 21, fontWeight: "600" },
  state: { flexDirection: "row", alignItems: "center", gap: 5 },
  stateLabel: { fontSize: 12, lineHeight: 16 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  reply: { fontSize: 14, lineHeight: 21, marginTop: 5 },
  time: { fontSize: 12, lineHeight: 16, marginTop: 5 },
  empty: { fontSize: 15, lineHeight: 21, paddingVertical: 28, textAlign: "center" },
  allChats: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
});
