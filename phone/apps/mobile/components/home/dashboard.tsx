import { MenuView } from "@expo/ui/community/menu";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { PairedBot } from "../../lib/ftbot/roster";
import { businessSections } from "../../lib/home/business-source";
import { useComputerLink } from "../../lib/home/computer-link";
import type { TodoRow } from "../../lib/home/dashboard";
import { dayPart, rosterCounts, todoRows } from "../../lib/home/dashboard";
import { mainChatRoute } from "../../lib/home/home-tabs";
import { useHomePalette } from "../../lib/home/palette";
import { useBusiness } from "../../lib/home/use-business";
import { refreshCustomers, useCustomers } from "../../lib/home/use-customers";
import { useWaitingAsks } from "../../lib/home/use-waiting-asks";
import { useDateLocale } from "../../lib/i18n/i18n";
import { formatThreadTime } from "../../lib/inbox/inbox";
import { useInboxDay } from "../../lib/inbox/use-inbox-day";
import { useResolvedAppearance } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";
import { LoadFailure } from "../ui/load-failure";
import { LoadingIndicator } from "../ui/loading-indicator";
import { BusinessSection, CustomersSection } from "./business-sections";
import { MetricCarousel } from "./metric-carousel";
import type { HomeRoster } from "./paired-home";
import { Orb, Sky } from "./sky";

const TODO_ROWS = 4;

export function Dashboard({
  computer,
  roster,
  main,
  active,
  bottomSpace,
  onAsk,
}: {
  computer: string;
  roster: HomeRoster;
  main: PairedBot | null;
  active: boolean;
  bottomSpace: number;
  onAsk: (text: string) => void;
}) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const { tokens } = palette;
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const link = useComputerLink();
  const locale = useDateLocale();
  useInboxDay();
  const { bots, groups, readAt } = roster;
  const known = readAt !== null || bots.length > 0;
  const counts = rosterCounts(bots, groups);
  const conversations = [...bots.map((bot) => [bot.id, bot.status, bot.updatedAt]), ...groups.map((group) => [group.id, group.updatedAt])];
  const asks = useWaitingAsks(computer, JSON.stringify(conversations), active && known);
  const todos = todoRows(bots, groups, asks);
  const shown = (count: number) => (known ? String(count) : "–");
  const names = (status: PairedBot["status"]) =>
    bots.filter((bot) => bot.status === status).map((bot) => bot.name).join(" · ");
  const openChats = () => router.push("/chats");
  const openTodo = ({ chat }: TodoRow) => {
    if (chat.kind === "group") router.push({ pathname: "/group-thread", params: { groupId: chat.id, name: chat.name } });
    else if (chat.id === main?.id) router.push(mainChatRoute(chat));
    else router.push({ pathname: "/thread", params: { botId: chat.id, name: chat.name } });
  };
  const now = new Date();
  const greeting = { morning: t`Good morning`, afternoon: t`Good afternoon`, evening: t`Good evening` }[
    dayPart(now.getHours())
  ];
  const date = new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", weekday: "short" }).format(now);
  const business = businessSections();
  const customers = useCustomers(computer, link.online, active && !business.fixture);
  const figures = useBusiness(computer, link.online, active && !business.fixture);
  const updated = readAt === null ? null : formatThreadTime(new Date(readAt).toISOString(), now, locale);

  return (
    <ScrollView
      contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: bottomSpace + 28 }}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl refreshing={roster.refreshing} onRefresh={() => void Promise.all([roster.refresh(), refreshCustomers(computer)])} tintColor={tokens.mutedForeground} />
      }
    >
      <Sky />
      <View style={styles.page}>
        <View style={styles.top}>
          <WorkspaceMenu name={link.name} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={todos.length ? t`Notifications, ${todos.length} waiting` : t`Notifications`}
            onPress={openChats}
            style={[styles.bell, { backgroundColor: palette.raised }]}
          >
            <NativeSymbol ios="bell" android="notifications-outline" size={19} color={tokens.foreground} />
            {todos.length ? <View style={[styles.bellDot, { backgroundColor: tokens.unread, borderColor: palette.raised }]} /> : null}
          </Pressable>
        </View>
        <View style={styles.greeting}>
          <View style={styles.fill}>
            <Text accessibilityRole="header" style={[styles.hello, { color: tokens.foreground }]}>
              {greeting}
            </Text>
            <View style={styles.meta}>
              <Text style={[styles.metaText, { color: tokens.mutedForeground }]}>{date}</Text>
              <View style={[styles.linkDot, { backgroundColor: link.online ? tokens.workingDot : tokens.faintForeground }]} />
              <Text style={[styles.metaText, { color: tokens.mutedForeground }]}>{link.label}</Text>
            </View>
          </View>
          <Orb size={56} />
        </View>

        <MetricCarousel
          active={active}
          metrics={[
            {
              key: "waiting",
              label: t`Assistants waiting for you`,
              value: shown(counts.waiting),
              detail: names("waiting_input") || (known ? t`Nobody is waiting for an answer` : link.label),
              onPress: openChats,
            },
            {
              key: "working",
              label: t`Assistants working`,
              value: shown(counts.working),
              detail: names("running") || (known ? t`Nobody is working right now` : link.label),
              onPress: openChats,
            },
            {
              key: "unread",
              label: t`Unread conversations`,
              value: shown(counts.unread),
              detail: known ? t`Bots and groups together` : link.label,
              onPress: openChats,
            },
          ]}
          summary={[
            { label: t`Assistants`, value: shown(counts.assistants) },
            { label: t`Working`, value: shown(counts.working) },
            { label: t`Unread`, value: shown(counts.unread) },
          ]}
        />

        <SectionHead title={t`To do today`} action={t`All`} onAction={openChats} />
        {roster.failure ? (
          <LoadFailure message={roster.failure} onRetry={() => void roster.refresh()} style={styles.failure} />
        ) : null}
        {todos.slice(0, TODO_ROWS).map((todo) => (
          <TodoItem key={todo.key} todo={todo} time={formatThreadTime(todo.at, now, locale)} onPress={() => openTodo(todo)} />
        ))}
        {todos.length ? null : known ? (
          <Text style={[styles.quiet, { color: tokens.mutedForeground }]}>{t`Nothing needs you right now.`}</Text>
        ) : roster.failure ? null : (
          <LoadingIndicator />
        )}

        <Pressable
          accessibilityRole="button"
          onPress={() => onAsk(t`Look through what is going on today and tell me what to handle first.`)}
          style={({ pressed }) => [styles.advice, { backgroundColor: palette.adviceFrom }, pressed && styles.pressed]}
        >
          <Orb size={26} />
          <View style={styles.fill}>
            <Text style={[styles.adviceTitle, { color: tokens.foreground }]}>{t`Ask FTbot what comes first`}</Text>
            <Text style={[styles.adviceBody, { color: tokens.mutedForeground }]}>
              {t`Opens a draft you can change before sending.`}
            </Text>
          </View>
          <NativeSymbol ios="chevron.right" android="chevron-forward" size={14} color={tokens.foreground} />
        </Pressable>

        {business.fixture ? (
          <Text accessibilityRole="alert" style={[styles.fixture, { color: tokens.warning }]}>
            {t`Development sample data. Not from your computer.`}
          </Text>
        ) : null}
        <SectionHead title={t`Customers`} />
        <CustomersSection
          section={business.fixture ? business.customers : customers.section}
          computer={business.fixture ? null : computer}
          loadMore={business.fixture ? null : customers.loadMore}
          loadingMore={customers.loadingMore}
          onAsk={onAsk}
        />
        <SectionHead title={t`Business`} />
        <BusinessSection section={business.fixture ? business.reports : figures} onAsk={onAsk} />

        {updated ? (
          <Text style={[styles.updated, { color: tokens.mutedForeground }]}>
            {link.online ? t`Assistants updated ${updated}` : t`${link.label} · last updated ${updated}`}
          </Text>
        ) : null}
      </View>
    </ScrollView>
  );
}

function WorkspaceMenu({ name }: { name: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const palette = useHomePalette();
  const colorScheme = useResolvedAppearance();
  const actions = [
    { id: "chats", title: t`All conversations`, image: "bubble.left.and.bubble.right" as const, open: () => router.push("/chats") },
    { id: "search", title: t`Search`, image: "magnifyingglass" as const, open: () => router.push("/search") },
    { id: "new-bot", title: t`New bot`, image: "plus" as const, open: () => router.push("/new-bot") },
    { id: "settings", title: t`Settings`, image: "gearshape" as const, open: () => router.push("/account") },
  ];
  return (
    <MenuView
      actions={actions.map(({ id, title, image }) => ({ id, title, image }))}
      colorScheme={colorScheme}
      onPressAction={({ nativeEvent }) => actions.find((action) => action.id === nativeEvent.event)?.open()}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={t`${name}, menu`}
        style={[styles.workspace, { backgroundColor: palette.raised }]}
      >
        <NativeSymbol ios="desktopcomputer" android="desktop-outline" size={16} color={palette.tokens.foreground} />
        <Text numberOfLines={1} style={[styles.workspaceName, { color: palette.tokens.foreground }]}>
          {name}
        </Text>
        <NativeSymbol ios="chevron.down" android="chevron-down" size={11} color={palette.tokens.foreground} />
      </View>
    </MenuView>
  );
}

function SectionHead({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const { tokens } = useHomePalette();
  return (
    <View style={styles.sectionHead}>
      <Text accessibilityRole="header" style={[styles.sectionTitle, { color: tokens.foreground }]}>
        {title}
      </Text>
      {action ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${action}`} hitSlop={10} onPress={onAction} style={styles.more}>
          <Text style={{ color: tokens.mutedForeground, fontSize: 14 }}>{action}</Text>
          <NativeSymbol ios="chevron.right" android="chevron-forward" size={11} color={tokens.mutedForeground} />
        </Pressable>
      ) : null}
    </View>
  );
}

function TodoItem({ todo, time, onPress }: { todo: TodoRow; time: string; onPress: () => void }): ReactNode {
  const { t } = useLingui();
  const palette = useHomePalette();
  const { tokens } = palette;
  const waiting = todo.reason === "waiting";
  const { name } = todo.chat;
  const { approve, text: question } = todo.ask ?? {};
  const title = approve
    ? t`${name} asks to: ${approve}`
    : question
      ? t`${name} asks: ${question}`
      : waiting
        ? t`${name} is waiting for your answer`
        : t`New messages from ${name}`;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.todo, { borderColor: tokens.border }, pressed && styles.pressed]}
    >
      <View style={[styles.tile, { backgroundColor: palette.soft }]}>
        <NativeSymbol
          ios={waiting ? "questionmark.bubble" : "envelope.badge"}
          android={waiting ? "help-circle-outline" : "mail-unread-outline"}
          size={18}
          color={waiting ? palette.waiting : tokens.foreground}
        />
      </View>
      <Text numberOfLines={2} style={[styles.todoText, { color: tokens.foreground }]}>
        {title}
      </Text>
      <Text style={{ color: tokens.mutedForeground, fontSize: 12 }}>{time}</Text>
      <NativeSymbol ios="chevron.right" android="chevron-forward" size={12} color={tokens.mutedForeground} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  page: { width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: 20 },
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  workspace: { minHeight: 44, maxWidth: 250, flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 22, paddingHorizontal: 15 },
  workspaceName: { flexShrink: 1, fontSize: 14, fontWeight: "600" },
  bell: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  bellDot: { position: "absolute", top: 10, end: 11, width: 10, height: 10, borderRadius: 5, borderWidth: 1.5 },
  greeting: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 18, marginBottom: 18 },
  hello: { fontSize: 30, lineHeight: 37, fontWeight: "700", letterSpacing: -0.5 },
  meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 7, marginTop: 4 },
  metaText: { fontSize: 14, lineHeight: 19 },
  linkDot: { width: 7, height: 7, borderRadius: 4, marginStart: 4 },
  sectionHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 20, marginBottom: 6, minHeight: 32 },
  sectionTitle: { fontSize: 21, lineHeight: 27, fontWeight: "700" },
  more: { flexDirection: "row", alignItems: "center", gap: 4 },
  todo: { minHeight: 58, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth },
  tile: { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  todoText: { flex: 1, fontSize: 16, lineHeight: 21 },
  quiet: { fontSize: 15, lineHeight: 21, paddingVertical: 12 },
  failure: { paddingVertical: 10, alignItems: "flex-start" },
  advice: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 20, borderCurve: "continuous", padding: 15, marginTop: 16 },
  adviceTitle: { fontSize: 16, lineHeight: 21, fontWeight: "600" },
  adviceBody: { fontSize: 14, lineHeight: 19, marginTop: 3 },
  pressed: { opacity: 0.65 },
  fixture: { fontSize: 13, lineHeight: 18, marginTop: 18 },
  updated: { fontSize: 12, lineHeight: 17, textAlign: "center", marginTop: 26 },
});
