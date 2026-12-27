import { useLingui } from "@lingui/react/macro";
import { useIsFocused, useLocalSearchParams, useNavigation } from "expo-router";
import { useLayoutEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import { CrmState, StaleNotice } from "../components/home/crm-state";
import { ActionButton, Card, GroupHead, LineRow, PersonMark, Tag } from "../components/home/kit";
import { SubPage } from "../components/home/page";
import { useStageLabels } from "../components/home/stage-label";
import type { BusinessRecord, CustomerDetail, RecordStage } from "../lib/ftbot/crm";
import { moneyText } from "../lib/home/business";
import { useCrmFreshness, useCustomer } from "../lib/home/crm-queries";
import { useAskMain } from "../lib/home/hand-over";
import { useHomePalette } from "../lib/home/palette";
import { useDateLocale } from "../lib/i18n/i18n";
import { formatThreadTime } from "../lib/inbox/inbox";

export default function CustomerScreen() {
  const { t } = useLingui();
  const { id = "", name = "" } = useLocalSearchParams<{ id?: string; name?: string }>();
  const navigation = useNavigation();
  useCrmFreshness(useIsFocused());
  const read = useCustomer(id);
  const { ask } = useAskMain();
  const shownName = read.state === "ready" ? read.data.customer.name : name;
  useLayoutEffect(() => {
    if (shownName) navigation.setOptions({ title: shownName });
  }, [navigation, shownName]);
  const draft = t`Draft a reply to ${shownName} for me to review. Don’t send it.`;
  return (
    <SubPage footer={read.state === "ready" ? <ActionButton label={t`Ask FTbot to draft a reply`} onPress={() => ask(draft)} /> : undefined}>
      <CrmState read={read} question={draft} onAsk={ask}>
        {(detail, stale) => (
          <>
            {stale ? <StaleNotice /> : null}
            <Detail key={id} detail={detail} />
          </>
        )}
      </CrmState>
    </SubPage>
  );
}

function Detail({ detail }: { detail: CustomerDetail }) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const locale = useDateLocale();
  const stages = useStageLabels();
  const { customer, payments, notes } = detail;
  const reports = detail.reports.filter((record) => !record.excluded);
  const stage = customer.stage ? stages[customer.stage] : null;
  const when = (at: number) => formatThreadTime(new Date(at).toISOString(), new Date(), locale);
  const kinds: Record<BusinessRecord["kind"], string> = { inquiry: t`Inquiry`, order: t`Order`, spend: t`Spend` };
  const recordStages: Record<RecordStage, string | null> = {
    open: null,
    quoted: t`Quoted`,
    ordered: t`Ordered`,
    lost: t`Lost`,
    confirmed: null,
    cancelled: t`Cancelled`,
    spent: null,
  };
  const about = [customer.country, customer.channel].filter(Boolean).join(" · ");
  return (
    <>
      <View style={styles.person}>
        <PersonMark id={customer.id} name={customer.name} size={52} />
        <View style={styles.fill}>
          <Text selectable style={[styles.name, { color: palette.text }]}>{customer.name}</Text>
          {about ? <Text style={[styles.small, { color: palette.muted }]}>{about}</Text> : null}
        </View>
        {stage ? <Tag label={stage.label} tone={stage.tone} /> : null}
      </View>

      {customer.latestNote ? <Text style={[styles.body, { color: palette.text }]}>{customer.latestNote.text}</Text> : null}

      {reports.length ? (
        <>
          <GroupHead title={t`Inquiries and orders`} />
          {reports.map((record, index) => (
            <LineRow
              key={record.id}
              first={index === 0}
              icon={record.kind === "order" ? { ios: "shippingbox", android: "cube-outline" } : { ios: "doc.text", android: "document-text-outline" }}
              title={record.what}
              detail={[kinds[record.kind], recordStages[record.stage], record.quantity, record.app, when(record.at)].filter(Boolean).join(" · ")}
              trailing={
                record.amount !== null && record.currency ? (
                  <Text style={[styles.amount, { color: palette.text }, record.stage === "cancelled" && [styles.cancelled, { color: palette.muted }]]}>
                    {moneyText(record.amount, record.currency, locale)}
                  </Text>
                ) : undefined
              }
            />
          ))}
        </>
      ) : null}
      {payments.length ? (
        <>
          <GroupHead title={t`Payments`} />
          {payments.map((payment, index) => (
            <LineRow
              key={payment.id}
              first={index === 0}
              title={payment.label}
              detail={payment.paidAt === null ? (payment.dueOn ? t`Due ${payment.dueOn}` : t`No due date`) : t`Paid ${when(payment.paidAt)}`}
              trailing={
                <View style={styles.payment}>
                  <Text style={[styles.amount, { color: palette.text }]}>{moneyText(payment.amount, payment.currency, locale)}</Text>
                  <Tag label={payment.paidAt === null ? t`Unpaid` : t`Paid`} tone={payment.paidAt === null ? "warm" : "green"} />
                </View>
              }
            />
          ))}
        </>
      ) : null}
      {customer.notes || notes.length ? (
        <>
          <GroupHead title={t`Notes`} />
          <Card style={styles.notes}>
            {customer.notes ? <Text selectable style={[styles.body, { color: palette.text }]}>{customer.notes}</Text> : null}
            {notes.map((note) => (
              <View key={note.id}>
                <Text selectable style={[styles.body, { color: palette.text }]}>{note.text}</Text>
                <Text style={[styles.small, { color: palette.muted }]}>{[note.by.name, when(note.at)].filter(Boolean).join(" · ")}</Text>
              </View>
            ))}
          </Card>
        </>
      ) : null}
      <Text style={[styles.small, styles.foot, { color: palette.muted }]}>{t`Messages with this customer stay on the computer.`}</Text>
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  person: { flexDirection: "row", alignItems: "center", gap: 13, marginTop: 6, marginBottom: 20 },
  name: { fontSize: 19, lineHeight: 25, fontWeight: "700" },
  small: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  body: { fontSize: 15, lineHeight: 22 },
  amount: { fontSize: 15, lineHeight: 20, fontWeight: "600" },
  cancelled: { textDecorationLine: "line-through" },
  payment: { alignItems: "flex-end", gap: 5 },
  notes: { gap: 14 },
  foot: { marginTop: 18 },
});
