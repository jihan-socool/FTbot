import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { Business, BusinessPeriod } from "../../lib/ftbot/crm";
import { axisDates, change, changeText, costPerInquiry, moneyText, runningTotal } from "../../lib/home/business";
import type { CrmRead } from "../../lib/home/crm-queries";
import { useHomePalette } from "../../lib/home/palette";
import { useDateLocale } from "../../lib/i18n/i18n";
import { formatThreadTime } from "../../lib/inbox/inbox";
import { CrmState, NothingYet, StaleNotice } from "./crm-state";
import { AdviceNote, CircleButton, GroupHead, LineRow, Metrics, PageTitle, Segments, Tag } from "./kit";
import { LineChart } from "./line-chart";
import { TabPage } from "./page";
import { TopBar } from "./top-bar";

export function BusinessBoard({
  read,
  bottomSpace,
  refresh,
  onAsk,
}: {
  read: CrmRead<Business>;
  bottomSpace: number;
  refresh: { refreshing: boolean; onRefresh: () => void };
  onAsk: (text: string) => void;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const question = t`How is business this month? Say where each figure comes from.`;
  return (
    <TabPage bottomSpace={bottomSpace} refresh={refresh}>
      <TopBar>
        <CircleButton icon={{ ios: "chart.pie", android: "pie-chart-outline" }} label={t`Inquiry sources`} onPress={() => router.push("/inquiry-sources")} />
      </TopBar>
      <PageTitle>{t`Business`}</PageTitle>
      <CrmState read={read} question={question} onAsk={onAsk}>
        {(business, stale) =>
          business.updatedAt === null ? (
            <NothingYet message={t`No figures yet. They appear once a bot records an inquiry, an order or spend on the computer.`} question={question} onAsk={onAsk} />
          ) : (
            <>
              {stale ? <StaleNotice /> : null}
              <Figures business={business} updatedAt={business.updatedAt} />
              <AdviceNote title={t`Ask FTbot about these figures`} detail={t`Opens a draft you can change before sending.`} onPress={() => onAsk(question)} />
            </>
          )
        }
      </CrmState>
    </TabPage>
  );
}

function Figures({ business, updatedAt }: { business: Business; updatedAt: number }) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const locale = useDateLocale();
  const router = useRouter();
  const [period, setPeriod] = useState<BusinessPeriod>("month");
  const [picked, setPicked] = useState<string | null>(null);
  const figures = business.periods.find((one) => one.period === period);
  const money = figures?.money.find((one) => one.currency === picked) ?? figures?.money[0];
  const periods: Record<BusinessPeriod, string> = { month: t`This month`, week: t`Last 7 days`, quarter: t`This quarter` };
  if (!figures) return null;
  const moved = money ? change(money.ordered, money.previousOrdered) : null;
  const cost = costPerInquiry(figures);
  const day = (date: string) => new Intl.DateTimeFormat(locale, { month: "2-digit", day: "2-digit" }).format(new Date(`${date}T12:00:00`));
  return (
    <>
      <Segments
        label={t`Period`}
        value={period}
        onChange={setPeriod}
        options={business.periods.map((one) => ({ value: one.period, label: periods[one.period] }))}
      />
      {figures.money.length > 1 && money ? (
        <View style={styles.currencies}>
          <Segments label={t`Currency`} value={money.currency} onChange={setPicked} options={figures.money.map((one) => ({ value: one.currency, label: one.currency }))} />
        </View>
      ) : null}
      <Text style={[styles.label, { color: palette.muted }]}>{money ? t`Orders (${money.currency})` : t`Orders`}</Text>
      <View style={styles.amountRow}>
        <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.amount, { color: palette.text }]}>
          {money && money.ordered !== null ? moneyText(money.ordered, money.currency, locale) : "–"}
        </Text>
        {moved === null ? null : <Tag label={changeText(moved, locale)} tone={moved < 0 ? "warm" : "green"} />}
      </View>
      {money && money.ordered !== null && money.series.length > 1 ? (
        <View style={styles.plot}>
          <LineChart id="business-orders" values={runningTotal(money.series)} height={165} grid />
          <View style={styles.axis}>
            {axisDates(money.series).map((date) => (
              <Text key={date} style={[styles.axisText, { color: palette.muted }]}>
                {day(date)}
              </Text>
            ))}
          </View>
          <Text style={[styles.axisText, { color: palette.muted }]}>{t`Confirmed orders added up day by day`}</Text>
        </View>
      ) : (
        <View style={styles.plot} />
      )}
      <Metrics
        large
        figures={[
          { label: t`Inquiries`, value: figures.inquiries === null ? "–" : String(figures.inquiries) },
          { label: t`Spend`, value: money && money.spend !== null ? moneyText(money.spend, money.currency, locale) : "–" },
          { label: t`Cost per inquiry`, value: cost ? moneyText(cost.amount, cost.currency, locale) : "–" },
        ]}
      />
      <View style={[styles.rows, { borderColor: palette.line }]}>
        <LineRow
          first
          icon={{ ios: "chart.pie", android: "pie-chart-outline" }}
          title={t`Inquiry sources`}
          detail={t`This month, by the app they came in through`}
          onPress={() => router.push("/inquiry-sources")}
        />
      </View>
      {figures.bots.length ? (
        <>
          <GroupHead title={t`Recorded by`} />
          {figures.bots.map((bot, index) => (
            <LineRow
              key={bot.id}
              first={index === 0}
              icon={{ ios: "person.crop.circle", android: "person-circle-outline" }}
              title={bot.name}
              detail={t`Inquiries ${bot.inquiries} · orders ${bot.orders} · spend ${bot.spends}`}
              trailing={<Text style={[styles.axisText, { color: palette.muted }]}>{formatThreadTime(new Date(bot.lastAt).toISOString(), new Date(), locale)}</Text>}
            />
          ))}
        </>
      ) : null}
      <Text style={[styles.updated, { color: palette.muted }]}>
        {t`Updated ${formatThreadTime(new Date(updatedAt).toISOString(), new Date(), locale)} · from what your bots recorded`}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  currencies: { marginTop: 10 },
  label: { fontSize: 14, lineHeight: 19, fontWeight: "600", marginTop: 20 },
  amountRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 4 },
  amount: { flexShrink: 1, fontSize: 42, lineHeight: 50, fontWeight: "700", letterSpacing: -1.8 },
  plot: { marginTop: 16, marginBottom: 20, gap: 6 },
  axis: { flexDirection: "row", justifyContent: "space-between" },
  axisText: { fontSize: 12, lineHeight: 17 },
  rows: { marginTop: 20, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 6 },
  updated: { fontSize: 12, lineHeight: 17, marginTop: 14 },
});
