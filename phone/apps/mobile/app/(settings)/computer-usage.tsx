import { useLingui } from "@lingui/react/macro";
import { formatCompactCount } from "@rakazo/core";
import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { NativeSegmentedControl } from "../../components/native/native-segmented-control";
import { SettingsFooter, SettingsGroup, SettingsLabel, SettingsRow } from "../../components/settings/settings-group";
import { SettingsScreen } from "../../components/settings/settings-screen";
import { LoadFailure } from "../../components/ui/load-failure";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import {
  computerUsage,
  type UsageBar,
  type UsageGroup,
  type UsageReport,
  usageBars,
  usageCost,
  usageRange,
  usageTokens,
} from "../../lib/ftbot/computer-settings";
import { useComputerQuery } from "../../lib/ftbot/use-computer-query";
import { dateLocaleForUi, useUiLocale } from "../../lib/i18n/i18n";
import { native, useThemedStyles } from "../../lib/native/native";

const PERIODS = ["7", "30", "90", "365"] as const;
type Period = (typeof PERIODS)[number];

const CHART_HEIGHT = 120;

const money = (usd: number) => (usd > 0 && usd < 0.01 ? "<$0.01" : `$${usd.toFixed(2)}`);

function calendarDate(key: string) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year!, month! - 1, day ?? 1);
}

/** AI usage on the paired computer over a chosen period, as its usage ledger counts it. */
export default function ComputerUsage() {
  const { t } = useLingui();
  const locale = dateLocaleForUi(useUiLocale());
  const styles = useThemedStyles(createUsageStyles);
  const [period, setPeriod] = useState<Period>("30");
  const [picked, setPicked] = useState<string | null>(null);
  const range = useMemo(() => usageRange(Number(period)), [period]);
  const key = [range.from, range.to];
  const bots = useComputerQuery(["usage", "bot", ...key], (client, signal) =>
    computerUsage(client, "bot", range, signal),
  );
  const models = useComputerQuery(["usage", "model", ...key], (client, signal) =>
    computerUsage(client, "model", range, signal),
  );
  const days = useComputerQuery(["usage", "day", ...key], (client, signal) =>
    computerUsage(client, "day", range, signal),
  );
  const error = bots.error ?? models.error ?? days.error;
  const retry = () => {
    void bots.refetch();
    void models.refetch();
    void days.refetch();
  };

  const tokenText = (count: number) => formatCompactCount(count, locale);
  const amount = (group: UsageGroup) => {
    const text = t`${tokenText(usageTokens(group))} tokens`;
    const cost = usageCost(group);
    return cost === null ? text : `${text} · ${money(cost)}`;
  };
  const dayLabel = (day: string) =>
    calendarDate(day).toLocaleDateString(locale, { month: "short", day: "numeric" });
  const barLabel = (bar: UsageBar) =>
    bar.key.length === 7
      ? calendarDate(bar.key).toLocaleDateString(locale, { year: "numeric", month: "short" })
      : dayLabel(bar.key);

  const periodPicker = (
    <NativeSegmentedControl
      accessibilityLabel={t`Period`}
      onChange={(next) => {
        setPeriod(next);
        setPicked(null);
      }}
      options={[
        { value: "7", label: t`7 days` },
        { value: "30", label: t`30 days` },
        { value: "90", label: t`90 days` },
        { value: "365", label: t`1 year` },
      ]}
      value={period}
    />
  );

  const breakdown = (title: string, report: UsageReport) => {
    if (!report.groups.length) return null;
    const total = usageTokens(report.total);
    return (
      <View style={styles.section}>
        <SettingsLabel>{title}</SettingsLabel>
        <SettingsGroup>
          {report.groups.map((group) => {
            const share = total > 0 ? Math.round((usageTokens(group) / total) * 100) : 0;
            const replies = group.turns;
            return (
              <SettingsRow
                key={group.key}
                title={group.label}
                detail={t`${share}% · ${replies} replies`}
                value={amount(group)}
              />
            );
          })}
        </SettingsGroup>
      </View>
    );
  };

  const content = () => {
    if (error) return <LoadFailure message={errorText(error, t`Could not load usage`)} onRetry={retry} />;
    if (!bots.data || !models.data || !days.data) return <ActivityIndicator />;
    const total = bots.data.total;
    const totalCost = usageCost(total);
    const bars = usageBars(range, days.data.groups);
    const peak = Math.max(0, ...bars.map((bar) => bar.tokens));
    const shown = bars.find((bar) => bar.key === picked);
    const activeDays = days.data.groups.filter((group) => usageTokens(group) > 0).length;
    const replies = total.turns;
    const cached = total.cachedInput;
    const perDay = activeDays > 0 ? tokenText(Math.round(usageTokens(total) / activeDays)) : "—";
    return (
      <>
        <View style={styles.cards}>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t`Tokens`}</Text>
            <Text style={styles.cardValue}>{tokenText(usageTokens(total))}</Text>
            <Text style={styles.cardNote}>{t`${replies} replies`}</Text>
          </View>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t`Cost`}</Text>
            <Text style={styles.cardValue}>{totalCost === null ? "—" : money(totalCost)}</Text>
            <Text style={styles.cardNote}>{t`Estimated`}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>
            {shown
              ? barLabel(shown)
              : bars.length > 0 && bars[0]!.key.length === 7
                ? t`Tokens by month`
                : t`Tokens by day`}
          </Text>
          <Text style={styles.cardValue}>
            {shown
              ? `${tokenText(shown.tokens)}${shown.cost > 0 ? ` · ${money(shown.cost)}` : ""}`
              : tokenText(usageTokens(total))}
          </Text>
          <View style={[styles.chart, { gap: bars.length > 40 ? 1 : 3 }]}>
            {bars.map((bar) => {
              const height = peak > 0 ? Math.max(2, (bar.tokens / peak) * CHART_HEIGHT) : 2;
              const faded = shown !== undefined && shown !== bar;
              const label = barLabel(bar);
              const barTokens = tokenText(bar.tokens);
              return (
                <Pressable
                  key={bar.key}
                  accessibilityRole="button"
                  accessibilityLabel={t`${label}: ${barTokens} tokens`}
                  onPress={() => setPicked(bar.key === picked ? null : bar.key)}
                  style={styles.barSlot}
                >
                  <View
                    style={[
                      styles.bar,
                      bar.tokens > 0 ? null : styles.emptyBar,
                      { height, opacity: faded ? 0.35 : 1 },
                    ]}
                  />
                </Pressable>
              );
            })}
          </View>
          {bars.length > 1 ? (
            <View style={styles.axis}>
              <Text style={styles.axisText}>{barLabel(bars[0]!)}</Text>
              <Text style={styles.axisText}>{barLabel(bars.at(-1)!)}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.section}>
          <SettingsLabel>{t`Activity summary`}</SettingsLabel>
          <SettingsGroup>
            <SettingsRow title={t`Replies`} value={String(replies)} />
            <SettingsRow title={t`Active days`} value={`${activeDays} / ${Number(period)}`} />
            <SettingsRow title={t`Tokens per active day`} value={perDay} />
          </SettingsGroup>
        </View>

        <View style={styles.section}>
          <SettingsLabel>{t`Tokens`}</SettingsLabel>
          <SettingsGroup>
            <SettingsRow title={t`Input`} value={tokenText(total.input - (cached ?? 0))} />
            {cached === undefined ? null : <SettingsRow title={t`Cached input`} value={tokenText(cached)} />}
            <SettingsRow title={t`Output`} value={tokenText(total.output)} />
          </SettingsGroup>
        </View>

        {breakdown(t`Bots`, bots.data)}
        {breakdown(t`Models`, models.data)}
        <SettingsFooter>{t`Costs are estimates where a provider gives no price.`}</SettingsFooter>
      </>
    );
  };

  return (
    <SettingsScreen>
      <View style={styles.section}>
        {periodPicker}
        <Text style={styles.caption}>
          {dayLabel(range.from)} – {dayLabel(range.to)}
        </Text>
      </View>
      {content()}
    </SettingsScreen>
  );
}

function createUsageStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    section: { gap: 7 },
    caption: { color: tokens.mutedForeground, fontSize: 13, textAlign: "center" },
    cards: { flexDirection: "row", gap: 12 },
    card: { flex: 1, gap: 4, padding: 16, borderRadius: 16, backgroundColor: native.groupedCell },
    cardTitle: { color: tokens.mutedForeground, fontSize: 13, fontWeight: "500" },
    cardValue: { color: tokens.foreground, fontSize: 22, fontWeight: "700", fontVariant: ["tabular-nums"] },
    cardNote: { color: tokens.mutedForeground, fontSize: 12 },
    chart: { flexDirection: "row", alignItems: "flex-end", height: CHART_HEIGHT, marginTop: 12 },
    barSlot: { flex: 1, height: "100%", justifyContent: "flex-end" },
    bar: { borderRadius: 2, backgroundColor: tokens.primary },
    emptyBar: { backgroundColor: tokens.border },
    axis: { flexDirection: "row", justifyContent: "space-between", marginTop: 6 },
    axisText: { color: tokens.mutedForeground, fontSize: 11 },
  });
}
