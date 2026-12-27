import { useLingui } from "@lingui/react/macro";
import { useIsFocused, useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { CrmState, NothingYet, StaleNotice } from "../components/home/crm-state";
import { ActionButton, GroupHead, LineRow, PersonMark } from "../components/home/kit";
import { SubPage } from "../components/home/page";
import { inquirySources } from "../lib/home/business";
import { useBusiness, useCrmFreshness, useInquiries } from "../lib/home/crm-queries";
import { useAskMain } from "../lib/home/hand-over";
import { useHomePalette } from "../lib/home/palette";
import { useDateLocale } from "../lib/i18n/i18n";
import { formatThreadTime } from "../lib/inbox/inbox";

const FILLS = ["#176AF4", "#60ADFF", "#95D6C4", "#B9A6F5", "#F2C48D"];
const UNKNOWN_FILL = "#CFD5DF";
const RECENT = 5;

export default function InquirySources() {
  const { t } = useLingui();
  const palette = useHomePalette();
  const router = useRouter();
  const locale = useDateLocale();
  const { ask } = useAskMain();
  const focused = useIsFocused();
  useCrmFreshness(focused);
  const business = useBusiness(focused);
  const month = business.state === "ready" ? business.data.periods.find((one) => one.period === "month") : undefined;
  const inquiries = useInquiries(month?.from ?? null);
  const read = business.state === "ready" ? inquiries : business;
  const question = t`Which channels brought this month’s inquiries, and what should I do next?`;
  const day = (at: number) => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(new Date(at));
  return (
    <SubPage footer={read.state === "ready" ? <ActionButton label={t`Ask FTbot what to do next`} onPress={() => ask(question)} /> : undefined}>
      <CrmState read={read} question={question} onAsk={ask}>
        {({ inquiries: records, complete }, stale) => {
          const sources = inquirySources(records);
          const total = records.length;
          const fill = (app: string, index: number) => (app ? FILLS[index % FILLS.length]! : UNKNOWN_FILL);
          if (!total) return <NothingYet message={t`No inquiries recorded this month.`} question={question} onAsk={ask} />;
          return (
            <>
              {stale ? <StaleNotice /> : null}
              <Text style={[styles.label, { color: palette.muted }]}>{t`Inquiries this month`}</Text>
              <View style={styles.line}>
                <Text style={[styles.total, { color: palette.text }]}>{complete ? total : `${total}+`}</Text>
                <Text style={[styles.small, { color: palette.muted }]}>{`${day(month?.from ?? Date.now())} – ${day(Date.now())}`}</Text>
              </View>
              <View accessible={false} style={styles.bar}>
                {sources.map(({ app, count }, index) => (
                  <View key={app} style={[styles.part, { flex: count, backgroundColor: fill(app, index) }]} />
                ))}
              </View>
              {sources.map(({ app, count }, index) => (
                <View key={app} accessible style={styles.source}>
                  <View style={[styles.swatch, { backgroundColor: fill(app, index) }]} />
                  <Text numberOfLines={1} style={[styles.sourceName, { color: palette.text }]}>{app || t`Source not recorded`}</Text>
                  <Text style={[styles.count, { color: palette.text }]}>{count}</Text>
                  <Text style={[styles.share, { color: palette.muted }]}>
                    {new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(count / total)}
                  </Text>
                </View>
              ))}
              <GroupHead title={t`Latest inquiries`} />
              {records.slice(0, RECENT).map((record, index) => {
                const { customer } = record;
                const id = customer?.id;
                return (
                  <LineRow
                    key={record.id}
                    first={index === 0}
                    lead={<PersonMark id={id ?? record.id} name={customer?.name ?? "?"} size={42} />}
                    title={record.what}
                    detail={[customer?.name, record.quantity, record.app, formatThreadTime(new Date(record.at).toISOString(), new Date(), locale)].filter(Boolean).join(" · ")}
                    onPress={id && customer ? () => router.push({ pathname: "/customer", params: { id, name: customer.name } }) : undefined}
                  />
                );
              })}
              <Text style={[styles.small, styles.foot, { color: palette.muted }]}>
                {t`Counted from what your bots recorded. Inquiries with no recorded source are listed on their own.`}
              </Text>
            </>
          );
        }}
      </CrmState>
    </SubPage>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 14, lineHeight: 19, fontWeight: "600", marginTop: 14 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  total: { fontSize: 44, lineHeight: 54, fontWeight: "700", letterSpacing: -1.6 },
  small: { fontSize: 13, lineHeight: 19 },
  bar: { flexDirection: "row", gap: 3, height: 11, borderRadius: 6, overflow: "hidden", marginTop: 12, marginBottom: 14 },
  part: { borderRadius: 3 },
  source: { minHeight: 38, flexDirection: "row", alignItems: "center", gap: 10 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  sourceName: { flex: 1, fontSize: 16, lineHeight: 21 },
  count: { fontSize: 16, lineHeight: 21, fontWeight: "600" },
  share: { minWidth: 58, fontSize: 14, lineHeight: 19, textAlign: "right" },
  foot: { marginTop: 14 },
});
