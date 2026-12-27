import { useLingui } from "@lingui/react/macro";
import { Redirect, useIsFocused, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, AppState, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { MobileBot, MobileGroup } from "../../lib/api/mobile-types";
import { useRosterSignals } from "../../lib/api/roster-signals";
import {
  currentReadySessionGeneration,
  currentSessionGeneration,
  settledSessionToken,
  subscribeSessionGeneration,
} from "../../lib/api/session";
import { mainBot, type PairedBot } from "../../lib/ftbot/roster";
import { useComputerLink } from "../../lib/home/computer-link";
import { useHomeBarLayout } from "../../lib/home/home-bar-layout";
import { refreshCrm, useBusiness, useCrmFreshness, useCustomers } from "../../lib/home/crm-queries";
import type { HomeTab } from "../../lib/home/home-tabs";
import { setCustomerFilter, setHomeTab, useHomeTab } from "../../lib/home/home-tabs";
import { useHomePalette } from "../../lib/home/palette";
import { useMainChat } from "../../lib/home/use-main-chat";
import { loadSavedInbox } from "../../lib/inbox/saved-chats";
import { onInboxChanged } from "../../lib/inbox/inbox-changes";
import { useInbox } from "../../lib/inbox/use-inbox";
import { forgetAppBadge, syncInboxAppBadge, unreadChatCount } from "../../lib/notifications/app-badge";
import { registerPushToken } from "../../lib/notifications/push";
import { usePublishSearchInbox } from "../../lib/search/use-publish-search-inbox";
import { NativeActionButton } from "../native/native-action-button";
import { BusinessBoard } from "./business-board";
import { ContentLibrary } from "./content-library";
import { CustomerList } from "./customer-list";
import { Dashboard } from "./dashboard";
import { HomeTabBar } from "./home-tab-bar";

export type HomeRoster = {
  bots: PairedBot[];
  groups: MobileGroup[];
  readAt: number | null;
  failure: string | null;
  refreshing: boolean;
  refresh: () => Promise<void>;
};

export function PairedHome() {
  const generation = useSyncExternalStore(subscribeSessionGeneration, currentSessionGeneration);
  const ready = useSyncExternalStore(subscribeSessionGeneration, currentReadySessionGeneration);
  const { key: computer } = useComputerLink();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let current = true;
    void settledSessionToken().then((token) => {
      if (current) setSignedIn(Boolean(token));
    });
    return () => {
      current = false;
    };
  }, [generation, ready]);
  if (signedIn === false) return <Redirect href="/sign-in" />;
  if (!signedIn || !computer) return <View style={styles.fill} />;
  return <Home key={`${generation}:${ready}:${computer}`} computer={computer} />;
}

function useHomeRoster(focused: boolean): HomeRoster {
  const space = useRef<{ busy: boolean; recoveryId: string | null }>({ busy: false, recoveryId: null });
  const inbox = useInbox(space);
  const { bots, setBots, groups, setGroups, spaces, setSpaces, me, setMe, badgeLoad, inboxLoaded, loadBots } = inbox;
  const [readAt, setReadAt] = useState<number | null>(null);
  useEffect(() => {
    if (badgeLoad) setReadAt(Date.now());
  }, [badgeLoad]);
  useRosterSignals(loadBots, focused);
  useEffect(() => onInboxChanged(() => void loadBots()), [loadBots]);
  useEffect(() => void registerPushToken().catch(() => undefined), []);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") forgetAppBadge();
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    let current = true;
    void loadSavedInbox().then((saved) => {
      if (!current || !saved || inboxLoaded.current) return;
      setBots(saved.bots);
      setGroups(saved.groups);
      setSpaces(saved.spaces);
      setMe(saved.me);
    });
    return () => {
      current = false;
    };
  }, []);
  const searchable = useMemo(
    () => spaces.map((entry) => (entry.id === me?.spaceId ? { ...entry, bots, groups } : entry)),
    [spaces, me?.spaceId, bots, groups],
  );
  usePublishSearchInbox(searchable, me !== null);
  const unread = unreadChatCount([{ bots, groups }]);
  useEffect(() => {
    if (badgeLoad) void syncInboxAppBadge(unread, badgeLoad.generation);
  }, [unread, badgeLoad]);
  return {
    bots: useMemo(() => bots.map(asPairedBot), [bots]),
    groups,
    readAt,
    failure: inbox.loadFailure?.message ?? inbox.error,
    refreshing: inbox.refreshing,
    refresh: inbox.refreshBots,
  };
}

/** A saved copy keeps neither the main bot's mark nor the replies, so neither is known until the computer answers. */
const asPairedBot = (bot: MobileBot): PairedBot => ({ lastReply: null, ...bot }) as PairedBot;

function Home({ computer }: { computer: string }) {
  const focused = useIsFocused();
  const router = useRouter();
  const { space } = useHomeBarLayout();
  const { tokens } = useHomePalette();
  const roster = useHomeRoster(focused);
  const tab = useHomeTab(computer);
  const main = mainBot(roster.bots);
  const chat = useMainChat(main, () => setHomeTab(computer, "ai"));
  useCrmFreshness(focused);
  const business = useBusiness(focused);
  const customers = useCustomers(focused);
  const [opened, setOpened] = useState<ReadonlySet<HomeTab>>(() => new Set([tab]));
  if (!opened.has(tab)) setOpened(new Set([...opened, tab]));
  const ask = (text: string) => chat.draft(text);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = {
    refreshing,
    onRefresh: () => {
      setRefreshing(true);
      void Promise.all([roster.refresh(), refreshCrm()]).finally(() => setRefreshing(false));
    },
  };

  const mainId = main?.id;
  useEffect(() => {
    if (tab !== "ai" || !focused || !mainId) return;
    setHomeTab(computer, "home");
    chat.open();
  }, [tab, focused, mainId, computer]);

  const pages: Array<{ name: HomeTab; page: ReactNode }> = [
    {
      name: "home",
      page: (
        <Dashboard
          roster={roster}
          main={main}
          business={business}
          customers={customers.read}
          bottomSpace={space}
          onAsk={ask}
          onBusiness={() => setHomeTab(computer, "business")}
          onCustomers={(filter) => {
            setCustomerFilter(filter);
            setHomeTab(computer, "customers");
          }}
        />
      ),
    },
    { name: "content", page: <ContentLibrary computer={computer} roster={roster} bottomSpace={space} /> },
    { name: "customers", page: <CustomerList feed={customers} business={business} bottomSpace={space} refresh={refresh} onAsk={ask} /> },
    { name: "business", page: <BusinessBoard read={business} bottomSpace={space} refresh={refresh} onAsk={ask} /> },
  ];
  return (
    <View style={[styles.fill, { backgroundColor: tokens.background }]}>
      {pages.map(({ name, page }) =>
        opened.has(name) || name === "home" ? (
          <Pane key={name} shown={tab === name}>
            {page}
          </Pane>
        ) : null,
      )}
      {tab === "ai" ? <MainChatMissing roster={roster} onPick={() => router.push("/chats")} /> : null}
      <HomeTabBar
        active={tab}
        onSelect={(next) => {
          if (next === "ai") chat.open();
          else setHomeTab(computer, next);
        }}
      />
    </View>
  );
}

function Pane({ shown, children }: { shown: boolean; children: ReactNode }) {
  return (
    <View
      pointerEvents={shown ? "auto" : "none"}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
      style={[StyleSheet.absoluteFill, !shown && styles.hidden]}
    >
      {children}
    </View>
  );
}

function MainChatMissing({ roster, onPick }: { roster: HomeRoster; onPick: () => void }) {
  const { t } = useLingui();
  const { tokens } = useHomePalette();
  const insets = useSafeAreaInsets();
  const { space } = useHomeBarLayout();
  if (roster.readAt === null && !roster.failure)
    return (
      <View style={[styles.fill, styles.centered]}>
        <ActivityIndicator accessibilityLabel={t`Finding FTbot…`} color={tokens.mutedForeground} />
      </View>
    );
  return (
    <View style={[styles.fill, styles.centered, { paddingTop: insets.top, paddingBottom: space }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: tokens.foreground }]}>
        {t`Couldn’t confirm which bot is your FTbot`}
      </Text>
      <Text style={[styles.body, { color: tokens.mutedForeground }]}>
        {roster.failure ?? t`The computer named no single FTbot. Nothing is sent until you pick a conversation yourself.`}
      </Text>
      <NativeActionButton label={t`Try again`} fill={false} busy={roster.refreshing} onPress={() => void roster.refresh()} />
      <NativeActionButton label={t`Pick a conversation`} fill={false} prominence="secondary" onPress={onPick} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { opacity: 0 },
  centered: { alignItems: "center", justifyContent: "center", gap: 14, paddingHorizontal: 32 },
  title: { fontSize: 20, lineHeight: 26, fontWeight: "600", textAlign: "center" },
  body: { fontSize: 15, lineHeight: 22, textAlign: "center" },
});
