import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useIsFocused, useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { GroupHead, PageTitle, PillButton, Tag } from "../components/home/kit";
import { SubPage } from "../components/home/page";
import { useStageLabels } from "../components/home/stage-label";
import { NativeSymbol } from "../components/native/native-symbol";
import { LoadFailure } from "../components/ui/load-failure";
import { LoadingIndicator } from "../components/ui/loading-indicator";
import { mainBot } from "../lib/ftbot/roster";
import { useCrmFreshness, useCustomers } from "../lib/home/crm-queries";
import { todoRows } from "../lib/home/dashboard";
import { useHomePalette } from "../lib/home/palette";
import { usePairedBots } from "../lib/home/roster-query";
import { followUps, weekOf } from "../lib/home/today";
import { useOpenChat } from "../lib/home/use-open-chat";
import { useDateLocale } from "../lib/i18n/i18n";
import { formatThreadTime } from "../lib/inbox/inbox";
import { useInboxDay } from "../lib/inbox/use-inbox-day";
import { queryClient, rpcQuery } from "../lib/query/query";

export default function FollowUps() {
  const { t } = useLingui();
  const palette = useHomePalette();
  const router = useRouter();
  const locale = useDateLocale();
  const focused = useIsFocused();
  const stages = useStageLabels();
  useInboxDay();
  useCrmFreshness(focused);
  const { bots, error, refetch } = usePairedBots(focused);
  const { data: groups = [] } = useQuery(rpcQuery("groups/list"), queryClient);
  const { read, more, loadMore } = useCustomers(focused);
  const openChat = useOpenChat(mainBot(bots ?? [])?.id);
  const customers = read.state === "ready" ? read.data : [];
  const rows = followUps(todoRows(bots ?? [], groups), customers);
  const today = new Date();
  const format = (options: Intl.DateTimeFormatOptions, date = today) => new Intl.DateTimeFormat(locale, options).format(date);
  return (
    <SubPage>
      <PageTitle>{format({ month: "long", day: "numeric" })}</PageTitle>
      <View accessible accessibilityLabel={format({ dateStyle: "full" })} style={styles.week}>
        {weekOf(today).map((date) => {
          const on = date.toDateString() === today.toDateString();
          return (
            <View key={date.toISOString()} style={[styles.day, on && { backgroundColor: palette.ink }]}>
              <Text maxFontSizeMultiplier={1.2} style={[styles.weekday, { color: on ? palette.onInk : palette.muted }]}>{format({ weekday: "narrow" }, date)}</Text>
              <Text maxFontSizeMultiplier={1.2} style={[styles.date, { color: on ? palette.onInk : palette.muted }]}>{date.getDate()}</Text>
            </View>
          );
        })}
      </View>
      <GroupHead title={t`Waiting on you`} />
      {error && !bots ? <LoadFailure message={error.message} onRetry={() => void refetch()} /> : null}
      {!bots && !error ? <LoadingIndicator /> : null}
      <View style={styles.rows}>
        {rows.map((row, index) => {
          const time = formatThreadTime(new Date(row.at).toISOString(), today, locale);
          const chat = row.kind === "chat" ? row.todo : null;
          const customer = row.kind === "customer" ? row.customer : null;
          const name = chat?.chat.name ?? customer?.name ?? "";
          const stage = customer?.stage ? stages[customer.stage] : null;
          const title = customer ? name : chat?.reason === "waiting" ? t`${name} is waiting for your answer` : t`New messages from ${name}`;
          const detail = customer ? customer.latestNote?.text || [customer.country, customer.channel].filter(Boolean).join(" · ") : null;
          return (
            <Pressable
              key={row.key}
              accessibilityRole="button"
              accessibilityLabel={[title, stage?.label, detail, time].filter(Boolean).join(", ")}
              onPress={() => {
                if (chat) openChat(chat);
                else if (customer) router.push({ pathname: "/customer", params: { id: customer.id, name } });
              }}
              style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
            >
              <View style={styles.rail}>
                <View style={[styles.dot, { backgroundColor: palette.accent }]} />
                {index < rows.length - 1 ? <View style={[styles.stem, { backgroundColor: palette.line }]} /> : null}
              </View>
              <Text style={[styles.time, { color: palette.muted }]}>{time}</Text>
              <View style={styles.fill}>
                <View style={styles.titleRow}>
                  <Text numberOfLines={2} style={[styles.title, { color: palette.text }]}>{title}</Text>
                  {stage ? <Tag label={stage.label} tone={stage.tone} /> : null}
                </View>
                {detail ? <Text numberOfLines={2} style={[styles.detail, { color: palette.muted }]}>{detail}</Text> : null}
              </View>
              <NativeSymbol ios="chevron.right" android="chevron-forward" size={12} color={palette.muted} />
            </Pressable>
          );
        })}
      </View>
      {bots && !rows.length ? <Text style={[styles.quiet, { color: palette.muted }]}>{t`Nothing needs you right now.`}</Text> : null}
      <View style={styles.foot}>
        {more ? <PillButton label={t`Check more customers`} onPress={loadMore} /> : null}
        <PillButton label={t`All conversations`} trailing={{ ios: "chevron.right", android: "chevron-forward" }} onPress={() => router.push("/chats")} />
      </View>
    </SubPage>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  week: { flexDirection: "row", justifyContent: "space-between", marginTop: 4 },
  day: { flex: 1, maxWidth: 44, alignItems: "center", gap: 8, borderRadius: 22, paddingVertical: 12 },
  weekday: { fontSize: 13, lineHeight: 17 },
  date: { fontSize: 17, lineHeight: 22, fontWeight: "600" },
  rows: { marginTop: 10 },
  row: { flexDirection: "row", gap: 12, minHeight: 66 },
  rail: { width: 14, alignItems: "center", paddingTop: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  stem: { flex: 1, width: 1, marginTop: 5 },
  time: { minWidth: 44, fontSize: 13, lineHeight: 21 },
  titleRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 10 },
  title: { flex: 1, fontSize: 16, lineHeight: 21, fontWeight: "600" },
  detail: { fontSize: 13, lineHeight: 18, marginTop: 4, marginBottom: 14 },
  quiet: { fontSize: 15, lineHeight: 21, paddingVertical: 12 },
  foot: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 10, marginTop: 18 },
});
