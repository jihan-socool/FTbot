import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Business, Customer } from "../../lib/ftbot/crm";
import type { PairedBot } from "../../lib/ftbot/roster";
import { change, changeText, moneyText, runningTotal } from "../../lib/home/business";
import { useComputerLink } from "../../lib/home/computer-link";
import type { CrmRead } from "../../lib/home/crm-queries";
import { dayPart, rosterCounts, todoRows } from "../../lib/home/dashboard";
import type { CustomerFilter } from "../../lib/home/home-tabs";
import { useHomePalette } from "../../lib/home/palette";
import { homeTasks } from "../../lib/home/today";
import { useOpenChat } from "../../lib/home/use-open-chat";
import { useDateLocale } from "../../lib/i18n/i18n";
import { formatThreadTime } from "../../lib/inbox/inbox";
import { useInboxDay } from "../../lib/inbox/use-inbox-day";
import { NativeSymbol } from "../native/native-symbol";
import { LoadFailure } from "../ui/load-failure";
import { LoadingIndicator } from "../ui/loading-indicator";
import { AdviceNote, Card, CircleButton, GroupHead, LineRow, Metrics } from "./kit";
import { LineChart } from "./line-chart";
import { TabPage } from "./page";
import type { HomeRoster } from "./paired-home";
import { Orb } from "./sky";
import { TopBar } from "./top-bar";

const TASK_ROWS = 6;
const NONE: Customer[] = [];

export function Dashboard({
  roster,
  main,
  business,
  customers,
  bottomSpace,
  onAsk,
  onBusiness,
  onCustomers,
}: {
  roster: HomeRoster;
  main: PairedBot | null;
  business: CrmRead<Business>;
  customers: CrmRead<Customer[]>;
  bottomSpace: number;
  onAsk: (text: string) => void;
  onBusiness: () => void;
  onCustomers: (filter: CustomerFilter) => void;
}) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const { tokens } = palette;
  const router = useRouter();
  const link = useComputerLink();
  const locale = useDateLocale();
  const openChat = useOpenChat(main?.id);
  useInboxDay();
  const { bots, groups, readAt } = roster;
  const known = readAt !== null || bots.length > 0;
  const tasks = homeTasks(todoRows(bots, groups), customers.state === "ready" ? customers.data : NONE);
  const now = new Date();
  const greeting = { morning: t`Good morning`, afternoon: t`Good afternoon`, evening: t`Good evening` }[dayPart(now.getHours())];
  const date = new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", weekday: "short" }).format(now);
  const updated = readAt === null ? null : formatThreadTime(new Date(readAt).toISOString(), now, locale);
  const stageRow = {
    "to-reply": (count: number) => ({ title: t`${count} customers to reply to`, icon: { ios: "bubble.left", android: "chatbubble-outline" } as const }),
    "to-quote": (count: number) => ({ title: t`${count} customers waiting for a quote`, icon: { ios: "doc.text", android: "document-text-outline" } as const }),
    "to-sample": (count: number) => ({ title: t`${count} customers waiting for a sample`, icon: { ios: "shippingbox", android: "cube-outline" } as const }),
  };

  return (
    <TabPage bottomSpace={bottomSpace} refresh={{ refreshing: roster.refreshing, onRefresh: () => void roster.refresh() }}>
      <TopBar>
        <CircleButton
          icon={{ ios: "bell", android: "notifications-outline" }}
          label={tasks.length ? t`Follow-ups, ${tasks.length} waiting` : t`Follow-ups`}
          dot={tasks.length > 0}
          onPress={() => router.push("/follow-ups")}
        />
      </TopBar>
      <View style={styles.greeting}>
        <View style={styles.fill}>
          <Text accessibilityRole="header" style={[styles.hello, { color: palette.text }]}>
            {greeting}
          </Text>
          <View style={styles.meta}>
            <Text style={[styles.metaText, { color: palette.muted }]}>{date}</Text>
            <View style={[styles.linkDot, { backgroundColor: link.online ? tokens.workingDot : tokens.faintForeground }]} />
            <Text style={[styles.metaText, { color: palette.muted }]}>{link.label}</Text>
          </View>
        </View>
        <Orb size={50} />
      </View>

      <Hero roster={roster} business={business} known={known} onBusiness={onBusiness} />

      <GroupHead title={t`To do today`} action={t`All`} onAction={() => router.push("/follow-ups")} />
      {roster.failure ? <LoadFailure message={roster.failure} onRetry={() => void roster.refresh()} style={styles.failure} /> : null}
      {tasks.slice(0, TASK_ROWS).map((task, index) => {
        if (task.kind === "stage") {
          const { title, icon } = stageRow[task.stage](task.count);
          return <LineRow key={task.key} first={index === 0} icon={icon} title={title} onPress={() => onCustomers(task.stage)} />;
        }
        const waiting = task.todo.reason === "waiting";
        const { name } = task.todo.chat;
        return (
          <LineRow
            key={task.key}
            first={index === 0}
            icon={waiting ? { ios: "questionmark.bubble", android: "help-circle-outline" } : { ios: "envelope.badge", android: "mail-unread-outline" }}
            title={waiting ? t`${name} is waiting for your answer` : t`New messages from ${name}`}
            trailing={<Text style={[styles.time, { color: palette.muted }]}>{formatThreadTime(task.todo.at, now, locale)}</Text>}
            onPress={() => openChat(task.todo)}
          />
        );
      })}
      {tasks.length ? null : known ? (
        <Text style={[styles.quiet, { color: palette.muted }]}>{t`Nothing needs you right now.`}</Text>
      ) : roster.failure ? null : (
        <LoadingIndicator />
      )}

      <AdviceNote
        title={t`Ask FTbot what comes first`}
        detail={t`Opens a draft you can change before sending.`}
        onPress={() => onAsk(t`Look through what is going on today and tell me what to handle first.`)}
      />
      {updated ? (
        <Text style={[styles.updated, { color: palette.muted }]}>
          {link.online ? t`Assistants updated ${updated}` : t`${link.label} · last updated ${updated}`}
        </Text>
      ) : null}
    </TabPage>
  );
}

function Hero({
  roster,
  business,
  known,
  onBusiness,
}: {
  roster: HomeRoster;
  business: CrmRead<Business>;
  known: boolean;
  onBusiness: () => void;
}) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const locale = useDateLocale();
  const router = useRouter();
  const month = business.state === "ready" ? business.data.periods.find((one) => one.period === "month") : undefined;
  const money = month?.money[0];
  if (month && money && money.ordered !== null) {
    const { currency } = money;
    const moved = change(money.ordered, money.previousOrdered);
    const spent = month.money.find((one) => one.spend !== null);
    return (
      <HeroCard label={t`Orders this month (${currency})`} onPress={onBusiness}>
        <View style={styles.heroFigure}>
          <View style={styles.fill}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.amount, { color: palette.text }]}>
              {moneyText(money.ordered, currency, locale)}
            </Text>
            {moved === null ? null : (
              <Text style={[styles.heroNote, { color: palette.muted }]}>
                <Text style={{ color: moved < 0 ? palette.waiting : palette.positive, fontWeight: "600" }}>{changeText(moved, locale)}</Text>{" "}
                {t`vs the same days last month`}
              </Text>
            )}
          </View>
          <View style={styles.heroPlot}>
            <LineChart id="home-orders" values={runningTotal(money.series)} height={76} />
          </View>
        </View>
        <Metrics
          figures={[
            { label: t`Inquiries`, value: month.inquiries === null ? "–" : String(month.inquiries) },
            { label: t`Spend`, value: spent ? moneyText(spent.spend ?? 0, spent.currency, locale) : "–" },
            { label: t`Orders`, value: String(money.orders) },
          ]}
        />
      </HeroCard>
    );
  }
  const counts = rosterCounts(roster.bots, roster.groups);
  const shown = (count: number) => (known ? String(count) : "–");
  const waiting = roster.bots.filter((bot) => bot.status === "waiting_input").map((bot) => bot.name).join(" · ");
  return (
    <HeroCard label={t`Assistants waiting for you`} onPress={() => router.push("/follow-ups")}>
      <Text style={[styles.amount, { color: palette.text }]}>{shown(counts.waiting)}</Text>
      <Text numberOfLines={1} style={[styles.heroNote, styles.heroCount, { color: palette.muted }]}>
        {waiting || (known ? t`Nobody is waiting for an answer` : t`Connecting…`)}
      </Text>
      <Metrics
        figures={[
          { label: t`Assistants`, value: shown(counts.assistants) },
          { label: t`Working`, value: shown(counts.working) },
          { label: t`Unread`, value: shown(counts.unread) },
        ]}
      />
    </HeroCard>
  );
}

function HeroCard({ label, onPress, children }: { label: string; onPress: () => void; children: React.ReactNode }) {
  const palette = useHomePalette();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => pressed && styles.pressed}>
      <Card>
        <View style={styles.heroHead}>
          <Text style={[styles.heroLabel, { color: palette.muted }]}>{label}</Text>
          <NativeSymbol ios="arrow.up.right" android="arrow-up-outline" size={15} color={palette.text} />
        </View>
        {children}
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.7 },
  greeting: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 14, marginBottom: 16 },
  hello: { fontSize: 30, lineHeight: 38, fontWeight: "700", letterSpacing: -0.8 },
  meta: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 7, marginTop: 4 },
  metaText: { fontSize: 14, lineHeight: 19 },
  linkDot: { width: 7, height: 7, borderRadius: 4, marginStart: 4 },
  heroHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  heroLabel: { flexShrink: 1, fontSize: 14, lineHeight: 19, fontWeight: "600" },
  heroFigure: { flexDirection: "row", alignItems: "flex-end", gap: 12, marginBottom: 14 },
  heroPlot: { width: "38%" },
  amount: { fontSize: 38, lineHeight: 46, fontWeight: "700", letterSpacing: -1.4, marginTop: 4 },
  heroNote: { fontSize: 14, lineHeight: 19, marginTop: 2 },
  heroCount: { marginBottom: 16 },
  time: { fontSize: 13, lineHeight: 18 },
  quiet: { fontSize: 15, lineHeight: 21, paddingVertical: 12 },
  failure: { paddingVertical: 10, alignItems: "flex-start" },
  updated: { fontSize: 12, lineHeight: 17, textAlign: "center", marginTop: 20 },
});
