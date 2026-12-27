import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import type { Business, Customer } from "../../lib/ftbot/crm";
import type { CrmRead } from "../../lib/home/crm-queries";
import type { CustomerFilter } from "../../lib/home/home-tabs";
import { setCustomerFilter, useCustomerFilter } from "../../lib/home/home-tabs";
import { useHomePalette } from "../../lib/home/palette";
import { useDateLocale } from "../../lib/i18n/i18n";
import { formatThreadTime } from "../../lib/inbox/inbox";
import { CrmState, NothingYet, StaleNotice } from "./crm-state";
import { AdviceNote, Card, CircleButton, Metrics, PageTitle, PersonMark, PillButton, Segments, Tag, TextLink } from "./kit";
import { TabPage } from "./page";
import { useStageLabels } from "./stage-label";
import { TopBar } from "./top-bar";

export type CustomerFeed = { read: CrmRead<Customer[]>; more: boolean; loadingMore: boolean; loadMore: () => void };

export function CustomerList({
  feed,
  business,
  bottomSpace,
  refresh,
  onAsk,
}: {
  feed: CustomerFeed;
  business: CrmRead<Business>;
  bottomSpace: number;
  refresh: { refreshing: boolean; onRefresh: () => void };
  onAsk: (text: string) => void;
}) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const router = useRouter();
  const filter = useCustomerFilter();
  const stages = useStageLabels();
  const month = business.state === "ready" ? business.data.periods.find((one) => one.period === "month") : undefined;
  const count = (value: number | null) => (value === null ? "–" : String(value));
  const filters: Array<{ value: CustomerFilter; label: string }> = [
    { value: "all", label: t`All` },
    { value: "to-reply", label: stages["to-reply"].label },
    { value: "to-quote", label: stages["to-quote"].label },
    { value: "to-sample", label: stages["to-sample"].label },
  ];
  const question = t`Which customers should I get back to today?`;
  return (
    <TabPage bottomSpace={bottomSpace} refresh={refresh}>
      <TopBar>
        <CircleButton icon={{ ios: "calendar.badge.clock", android: "calendar-outline" }} label={t`Follow-ups`} onPress={() => router.push("/follow-ups")} />
      </TopBar>
      <PageTitle trailing={<TextLink accent label={t`Follow-ups`} onPress={() => router.push("/follow-ups")} />}>{t`Customers`}</PageTitle>
      <CrmState read={feed.read} question={question} onAsk={onAsk}>
        {(customers, stale) => {
          const shown = filter === "all" ? customers : customers.filter((customer) => customer.stage === filter);
          return (
            <>
              {stale ? <StaleNotice /> : null}
              {month ? (
                <Card style={styles.month}>
                  <View style={styles.monthHead}>
                    <Text style={[styles.monthTitle, { color: palette.text }]}>{t`Inquiries this month`}</Text>
                    <TextLink label={t`Sources`} onPress={() => router.push("/inquiry-sources")} />
                  </View>
                  <Metrics
                    figures={[
                      { label: t`Inquiries`, value: count(month.inquiries) },
                      { label: t`Same days last month`, value: count(month.previousInquiries) },
                      { label: t`Orders`, value: count(month.money.reduce((sum, one) => sum + one.orders, 0)) },
                    ]}
                  />
                </Card>
              ) : null}
              {customers.length ? (
                <>
                  <Segments label={t`Customers`} options={filters} value={filter} onChange={setCustomerFilter} />
                  <View style={styles.list}>
                    {shown.map((customer, index) => (
                      <CustomerRow
                        key={customer.id}
                        customer={customer}
                        first={index === 0}
                        onPress={() => router.push({ pathname: "/customer", params: { id: customer.id, name: customer.name } })}
                      />
                    ))}
                    {shown.length ? null : (
                      <Text style={[styles.quiet, { color: palette.muted }]}>
                        {feed.more ? t`None among the customers loaded so far.` : t`No customers here right now.`}
                      </Text>
                    )}
                  </View>
                  {feed.more ? (
                    <View style={styles.more}>
                      {feed.loadingMore ? <ActivityIndicator color={palette.muted} /> : <PillButton label={t`Load more`} onPress={feed.loadMore} />}
                    </View>
                  ) : null}
                  <AdviceNote title={question} detail={t`Opens a draft you can change before sending.`} onPress={() => onAsk(question)} />
                </>
              ) : (
                <NothingYet message={t`No customers yet. A bot adds them on the computer as it works with them.`} question={question} onAsk={onAsk} />
              )}
            </>
          );
        }}
      </CrmState>
    </TabPage>
  );
}

function CustomerRow({ customer, first, onPress }: { customer: Customer; first: boolean; onPress: () => void }) {
  const palette = useHomePalette();
  const locale = useDateLocale();
  const stages = useStageLabels();
  const stage = customer.stage ? stages[customer.stage] : null;
  const time = customer.lastContactAt === null ? null : formatThreadTime(new Date(customer.lastContactAt).toISOString(), new Date(), locale);
  const about = customer.latestNote?.text || customer.notes || [customer.country, customer.channel].filter(Boolean).join(" · ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[customer.name, stage?.label, about, time].filter(Boolean).join(", ")}
      onPress={onPress}
      style={({ pressed }) => [styles.row, !first && [styles.rowTop, { borderColor: palette.line }], pressed && styles.pressed]}
    >
      <PersonMark id={customer.id} name={customer.name} />
      <View style={styles.fill}>
        <View style={styles.line}>
          <Text numberOfLines={1} style={[styles.name, { color: palette.text }]}>
            {customer.name}
          </Text>
          {time ? <Text style={[styles.time, { color: palette.muted }]}>{time}</Text> : null}
        </View>
        <View style={styles.line}>
          <Text numberOfLines={1} style={[styles.about, { color: palette.muted }]}>
            {about}
          </Text>
          {stage ? <Tag label={stage.label} tone={stage.tone} /> : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0, gap: 5 },
  pressed: { opacity: 0.6 },
  month: { marginBottom: 16, gap: 14 },
  monthHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  monthTitle: { fontSize: 16, lineHeight: 21, fontWeight: "600" },
  list: { marginTop: 4 },
  row: { minHeight: 74, flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
  rowTop: { borderTopWidth: StyleSheet.hairlineWidth },
  line: { minHeight: 23, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 },
  name: { flexShrink: 1, fontSize: 16, lineHeight: 21, fontWeight: "600" },
  time: { fontSize: 13, lineHeight: 18 },
  about: { flex: 1, fontSize: 14, lineHeight: 19 },
  quiet: { fontSize: 15, lineHeight: 21, textAlign: "center", paddingVertical: 28 },
  more: { alignItems: "center", paddingVertical: 12 },
});
