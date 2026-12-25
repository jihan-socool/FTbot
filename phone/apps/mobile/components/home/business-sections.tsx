import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import type { BusinessReport, CustomerSummary, ReportPeriod, ReportSection } from "../../lib/home/business-report";
import { availablePeriods, costPerInquiry, seriesPath } from "../../lib/home/business-report";
import { customerMoney } from "../../lib/ftbot/customers";
import { useHomePalette } from "../../lib/home/palette";
import { type Customers, useCustomerRecord } from "../../lib/home/use-customers";
import { useDateLocale } from "../../lib/i18n/i18n";
import { formatThreadTime } from "../../lib/inbox/inbox";
import { NativeActionButton } from "../native/native-action-button";
import { SegmentedPills } from "../native/segmented-pills";
import { LoadFailure } from "../ui/load-failure";
import { LoadingIndicator } from "../ui/loading-indicator";

const CHART = { width: 320, height: 110 };
const FIRST_CUSTOMERS = 5;
const MORE_CUSTOMERS = 20;
const RECORD_NOTES = 5;

type SectionProps<T> = { section: ReportSection<T>; onAsk: (text: string) => void };

function SectionBody<T>({
  section,
  missing,
  stale,
  question,
  onAsk,
  children,
}: SectionProps<T> & { missing: string; stale: string; question: string; children: (data: T) => ReactNode }) {
  const { t } = useLingui();
  const { tokens } = useHomePalette();
  const locale = useDateLocale();
  if (section.state === "loading") return <LoadingIndicator />;
  if (section.state === "failed") return <LoadFailure message={section.message} onRetry={section.retry} />;
  if (section.state === "denied")
    return (
      <View style={styles.missing}>
        <Text style={[styles.body, { color: tokens.mutedForeground }]}>{section.message}</Text>
        <NativeActionButton label={t`Try again`} fill={false} prominence="secondary" onPress={section.retry} />
      </View>
    );
  const about =
    section.state === "unsupported"
      ? null
      : t`${section.source} · updated ${formatThreadTime(section.updatedAt, new Date(), locale)}`;
  if (section.state !== "ready")
    return (
      <View style={styles.missing}>
        <Text style={[styles.body, { color: tokens.mutedForeground }]}>
          {section.state === "unsupported" ? missing : t`Nothing recorded yet.`}
        </Text>
        {about ? <Text style={[styles.about, { color: tokens.mutedForeground }]}>{about}</Text> : null}
        <NativeActionButton label={t`Ask FTbot`} fill={false} prominence="secondary" onPress={() => onAsk(question)} />
      </View>
    );
  return (
    <View>
      {section.stale ? (
        <Text style={[styles.notice, { color: tokens.warning }]}>{stale}</Text>
      ) : null}
      {section.partial ? (
        <Text style={[styles.notice, { color: tokens.warning }]}>{t`Some figures are missing from the source.`}</Text>
      ) : null}
      {children(section.data)}
      <Text style={[styles.about, { color: tokens.mutedForeground }]}>{about}</Text>
    </View>
  );
}

export function CustomersSection({
  section,
  onAsk,
  computer,
  loadMore,
  loadingMore,
}: SectionProps<CustomerSummary[]> &
  Pick<Customers, "loadMore" | "loadingMore"> & {
    /** The computer whose records open under a customer; null for sample customers. */
    computer: string | null;
  }) {
  const { t } = useLingui();
  const [shown, setShown] = useState(FIRST_CUSTOMERS);
  return (
    <SectionBody
      section={section}
      onAsk={onAsk}
      missing={t`Customers need a newer FTbot on the computer. Update it there, then try again.`}
      stale={t`This list may be out of date.`}
      question={t`Which customers should I get back to today?`}
    >
      {(customers) => (
        <>
          {customers.slice(0, shown).map((customer) => (
            <CustomerRow key={customer.id} customer={customer} computer={computer} onAsk={onAsk} />
          ))}
          {customers.length > shown || loadMore ? (
            <NativeActionButton
              label={t`Show more customers`}
              fill={false}
              prominence="secondary"
              busy={loadingMore}
              style={styles.more}
              onPress={() => {
                if (customers.length < shown + MORE_CUSTOMERS) loadMore?.();
                setShown(shown + MORE_CUSTOMERS);
              }}
            />
          ) : null}
        </>
      )}
    </SectionBody>
  );
}

function CustomerRow({
  customer,
  computer,
  onAsk,
}: {
  customer: CustomerSummary;
  computer: string | null;
  onAsk: (text: string) => void;
}) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const { tokens } = palette;
  const locale = useDateLocale();
  const [open, setOpen] = useState(false);
  const { name, source } = customer;
  const when = customer.lastContactAt && formatThreadTime(customer.lastContactAt, new Date(), locale);
  const contacted = when ? t`Last contact ${when}` : t`No contact recorded`;
  return (
    <View style={[styles.customer, { borderColor: tokens.border }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((now) => !now)}
        style={styles.customerRow}
      >
        <View style={[styles.initial, { backgroundColor: palette.accentTint }]}>
          <Text style={{ color: palette.accent, fontSize: 15, fontWeight: "600" }}>{Array.from(name)[0]}</Text>
        </View>
        <View style={styles.fill}>
          <View style={styles.line}>
            <Text numberOfLines={1} style={[styles.name, { color: tokens.foreground }]}>{name}</Text>
            {when ? <Text style={[styles.small, { color: tokens.mutedForeground }]}>{when}</Text> : null}
          </View>
          <View style={styles.line}>
            <Text numberOfLines={open ? undefined : 1} style={[styles.note, { color: tokens.mutedForeground }]}>{customer.note}</Text>
            <Text style={[styles.status, { color: palette.accent, backgroundColor: palette.accentTint }]}>{customer.status}</Text>
          </View>
        </View>
      </Pressable>
      {open ? (
        <View style={styles.details}>
          <Text style={[styles.small, { color: tokens.mutedForeground }]}>
            {[contacted, source].filter(Boolean).join(" · ")}
          </Text>
          {customer.contact?.length ? (
            <Text selectable style={[styles.small, { color: tokens.mutedForeground }]}>{customer.contact.join(" · ")}</Text>
          ) : null}
          {computer ? <CustomerHistory computer={computer} id={customer.id} /> : null}
          <NativeActionButton
            label={t`Draft a reply`}
            fill={false}
            prominence="secondary"
            onPress={() => onAsk(t`Draft a reply to ${name} for me to review. Don’t send it.`)}
          />
        </View>
      ) : null}
    </View>
  );
}

function CustomerHistory({ computer, id }: { computer: string; id: string }) {
  const { t } = useLingui();
  const { tokens } = useHomePalette();
  const locale = useDateLocale();
  const { data, error, refetch } = useCustomerRecord(computer, id);
  if (!data) return error ? <LoadFailure message={error.message} onRetry={() => void refetch()} /> : <LoadingIndicator />;
  const line = [styles.small, { color: tokens.foreground }];
  return (
    <View style={styles.history}>
      {data.payments.map(({ id: payment, label, amount, currency, paidAt, dueOn }) => {
        const money = customerMoney(amount, currency, locale);
        const state = paidAt !== null ? t`Paid` : dueOn ? t`Unpaid, due ${dueOn}` : t`Unpaid`;
        return <Text key={payment} style={line}>{`${label} · ${money} · ${state}`}</Text>;
      })}
      {(data.reports ?? []).filter((report) => !report.excluded).map((report) => {
        const kind = report.kind === "order" ? (report.stage === "cancelled" ? t`Cancelled order` : t`Order`) : t`Inquiry`;
        const money = report.amount !== null && report.currency ? customerMoney(report.amount, report.currency, locale) : null;
        const day = formatThreadTime(new Date(report.at).toISOString(), new Date(), locale);
        return <Text key={report.id} style={line}>{[day, kind, report.what, money].filter(Boolean).join(" · ")}</Text>;
      })}
      {data.notes.slice(0, RECORD_NOTES).map((note) => (
        <Text key={note.id} style={line}>
          {`${formatThreadTime(new Date(note.at).toISOString(), new Date(), locale)}  ${note.text}`}
        </Text>
      ))}
    </View>
  );
}

export function BusinessSection({ section, onAsk }: SectionProps<BusinessReport[]>) {
  const { t } = useLingui();
  return (
    <SectionBody
      section={section}
      onAsk={onAsk}
      missing={t`Business figures need a newer FTbot on the computer. Update it there, then try again.`}
      stale={t`These figures may be out of date.`}
      question={t`How is business this month? Say where each figure comes from.`}
    >
      {(reports) => <Report reports={reports} />}
    </SectionBody>
  );
}

function Report({ reports }: { reports: BusinessReport[] }) {
  const { t } = useLingui();
  const palette = useHomePalette();
  const { tokens } = palette;
  const locale = useDateLocale();
  const periods = availablePeriods(reports);
  const [picked, setPicked] = useState<ReportPeriod>("month");
  const [pickedCurrency, setPickedCurrency] = useState<string | null>(null);
  const period = periods.includes(picked) ? picked : periods[0];
  const inPeriod = reports.filter((candidate) => candidate.period === period);
  const report = inPeriod.find((candidate) => candidate.currency === pickedCurrency) ?? inPeriod[0];
  if (!report || !period) return null;
  const { currency } = report;
  const currencies = inPeriod.flatMap((candidate) => candidate.currency ?? []);
  const labels: Record<ReportPeriod, string> = { month: t`This month`, week: t`Last 7 days`, quarter: t`This quarter` };
  const unavailable = t`No data`;
  const money = (value: number | null, digits = 0) =>
    value === null || currency === null
      ? unavailable
      : new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: digits }).format(value);
  const count = (value: number | null) => (value === null ? unavailable : new Intl.NumberFormat(locale).format(value));
  const change =
    report.revenueChange === null
      ? null
      : `${report.revenueChange > 0 ? "+" : ""}${new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(report.revenueChange)}`;
  const line = seriesPath(report.series.map((point) => point.value), CHART.width, CHART.height);
  const day = (date: string) => new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric" }).format(new Date(`${date}T12:00:00`));
  return (
    <View style={styles.report}>
      {periods.length > 1 ? (
        <SegmentedPills
          accessibilityLabel={t`Period`}
          value={period}
          onChange={setPicked}
          options={periods.map((value) => ({ value, label: labels[value] }))}
        />
      ) : (
        <Text style={[styles.small, { color: tokens.mutedForeground }]}>{labels[period]}</Text>
      )}
      {currency !== null && currencies.length > 1 ? (
        <SegmentedPills
          accessibilityLabel={t`Currency`}
          value={currency}
          onChange={setPickedCurrency}
          options={currencies.map((value) => ({ value, label: value }))}
        />
      ) : null}
      <View>
        <Text style={[styles.small, { color: tokens.mutedForeground }]}>{t`Confirmed orders`}</Text>
        <View style={styles.line}>
          <Text style={[styles.revenue, { color: tokens.foreground }]}>{money(report.revenue)}</Text>
          {change ? (
            <Text style={[styles.change, { color: (report.revenueChange ?? 0) >= 0 ? palette.positive : tokens.destructive }]}>
              {t`${change} vs previous period`}
            </Text>
          ) : null}
        </View>
      </View>
      {line ? (
        <View>
          <Svg width="100%" height={CHART.height + 8} viewBox={`0 -4 ${CHART.width} ${CHART.height + 8}`} preserveAspectRatio="none">
            <Defs>
              <LinearGradient id="revenue-area" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={palette.accent} stopOpacity={0.28} />
                <Stop offset="1" stopColor={palette.accent} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Path d={`${line} L${CHART.width} ${CHART.height} L0 ${CHART.height} Z`} fill="url(#revenue-area)" />
            <Path d={line} fill="none" stroke={palette.accent} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
          </Svg>
          <View style={styles.line}>
            <Text style={[styles.small, { color: tokens.mutedForeground }]}>{day(report.series[0]!.date)}</Text>
            <Text style={[styles.small, { color: tokens.mutedForeground }]}>{day(report.series.at(-1)!.date)}</Text>
          </View>
        </View>
      ) : null}
      <View style={[styles.figures, { borderColor: tokens.border }]}>
        {[
          { label: t`Payments received`, value: money(report.received) },
          { label: t`Inquiries`, value: count(report.inquiries) },
          { label: t`Spend`, value: money(report.spend) },
          { label: t`Cost per inquiry`, value: money(report.spendElsewhere ? null : costPerInquiry(report), 2) },
        ].map((figure) => (
          <View key={figure.label} accessible style={styles.figureCell}>
            <Text style={[styles.small, { color: tokens.mutedForeground }]}>{figure.label}</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.figure, { color: tokens.foreground }]}>{figure.value}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  missing: { gap: 10, alignItems: "flex-start", paddingVertical: 4 },
  body: { fontSize: 15, lineHeight: 22 },
  notice: { fontSize: 13, lineHeight: 18, marginBottom: 6 },
  about: { fontSize: 12, lineHeight: 17, marginTop: 8 },
  small: { fontSize: 12, lineHeight: 17 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  customer: { borderBottomWidth: StyleSheet.hairlineWidth },
  customerRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
  initial: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  name: { flexShrink: 1, fontSize: 16, lineHeight: 21, fontWeight: "600" },
  note: { flex: 1, fontSize: 14, lineHeight: 20 },
  status: { fontSize: 12, lineHeight: 16, fontWeight: "600", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 7, overflow: "hidden" },
  details: { gap: 10, alignItems: "flex-start", paddingStart: 56, paddingBottom: 14 },
  history: { gap: 5, alignSelf: "stretch" },
  more: { alignSelf: "flex-start", marginTop: 12 },
  report: { gap: 14, paddingTop: 4 },
  revenue: { flexShrink: 1, fontSize: 32, lineHeight: 40, fontWeight: "700", letterSpacing: -0.8 },
  change: { flexShrink: 1, fontSize: 13, lineHeight: 18, textAlign: "right" },
  figures: { flexDirection: "row", flexWrap: "wrap", rowGap: 14, paddingTop: 13, borderTopWidth: StyleSheet.hairlineWidth },
  figureCell: { width: "50%", paddingEnd: 12 },
  figure: { fontSize: 19, lineHeight: 25, fontWeight: "600", marginTop: 3 },
});
