import { useCallback, useEffect, useState } from "react";
import type { LocaleKey } from "@/locales";
import { BOT_ABILITIES, PERSON_FEATURES, type BotAbility, type BotAbilityCount, type FeatureCount, type FeatureUseReport, type PersonFeature, type PersonFeatureCounts } from "../../../shared/feature-use";
import { formatListTime } from "@/lib/clock-time";
import { readFeatureUse, saveFeatureUse } from "@/lib/feature-use";
import { t } from "@/lib/i18n";
import { useFeature } from "@/lib/use-feature";
import { Segmented, SettingRow, SettingsEmptyRow, SettingsGroup, SettingsRows, Switch } from "../SettingsPrimitives";
import { ADVANCED_PAGES, SETTINGS_PAGES, visiblePages, type SettingsPageId } from "./settings-index";
import { pageLabel } from "./SettingsNav";
import { useSettingsShell } from "./settings-shell";
import { SettingsUnreachable } from "./SettingsStates";

type AppFeature = Exclude<PersonFeature, `settings.${string}`>;
type Area = "chat" | "bots" | "tools";

const AREA: Record<Area, LocaleKey> = { chat: "featureUse.area.chat", bots: "featureUse.area.bots", tools: "featureUse.area.tools" };
const FEATURES: Record<AppFeature, readonly [Area, LocaleKey]> = {
  sendMessage: ["chat", "featureUse.sendMessage"],
  sendRoomMessage: ["chat", "featureUse.sendRoomMessage"],
  newThread: ["chat", "featureUse.newThread"],
  chooseModel: ["chat", "featureUse.chooseModel"],
  stopTurn: ["chat", "featureUse.stopTurn"],
  steerTurn: ["chat", "featureUse.steerTurn"],
  editMessage: ["chat", "featureUse.editMessage"],
  forkThread: ["chat", "featureUse.forkThread"],
  answerCard: ["chat", "featureUse.answerCard"],
  decideApproval: ["chat", "featureUse.decideApproval"],
  call: ["chat", "featureUse.call"],
  searchPalette: ["chat", "palette.label"],
  newBot: ["bots", "sidebar.newBot"],
  duplicateBot: ["bots", "featureUse.duplicateBot"],
  newRoom: ["bots", "sidebar.newChannel.title"],
  newProject: ["bots", "featureUse.newProject"],
  botPanel: ["bots", "featureUse.botPanel"],
  computerPanel: ["bots", "featureUse.computerPanel"],
  activityPanel: ["bots", "activity.panel.title"],
  inspectorPanel: ["bots", "inspector.title"],
  automations: ["tools", "sidebar.nav.automations"],
  createAutomation: ["tools", "featureUse.createAutomation"],
  runAutomation: ["tools", "featureUse.runAutomation"],
  files: ["tools", "sidebar.nav.files"],
  business: ["tools", "business.title"],
  messages: ["tools", "messages.title"],
  customers: ["tools", "crm.title"],
  teamMap: ["tools", "sidebar.nav.teamMap"],
  publishedApps: ["tools", "sidebar.nav.publishedApps"],
  skillBurgers: ["tools", "skillBurger.list.title"],
  webPanel: ["tools", "webPanels.settings.title"],
  apps: ["tools", "sidebar.nav.connectedApps"],
  mcpServers: ["tools", "mcp.title"],
  notifications: ["tools", "notifications.title"],
  shortcuts: ["tools", "shortcuts.title"],
};
const ABILITIES: Record<BotAbility, LocaleKey> = {
  browser: "featureUse.bot.browser", computer: "featureUse.bot.computer", files: "featureUse.bot.files", commands: "featureUse.bot.commands", web: "featureUse.bot.web",
  data: "featureUse.bot.data", apps: "featureUse.bot.apps", teammates: "featureUse.bot.teammates", automations: "featureUse.bot.automations", customers: "featureUse.bot.customers",
  memory: "featureUse.bot.memory", skills: "featureUse.bot.skills", pages: "featureUse.bot.pages", images: "featureUse.bot.images", phone: "featureUse.bot.phone",
};

interface Row {
  id: string;
  title: string;
  area?: string;
  advanced?: boolean;
  use?: FeatureCount & Partial<BotAbilityCount>;
}

const times = (count: number) => t(count === 1 ? "featureUse.times.one" : "featureUse.times", { count });

function UseRow({ row }: { row: Row }) {
  const { use } = row;
  return (
    <SettingRow title={row.title} subtitle={row.area} tag={row.advanced ? t("settings.simple.advanced") : undefined}>
      {use && <span data-feature-count={use.count} className="text-right text-[13px] leading-[18px] tabular-nums text-ink-secondary">
        {[times(use.count), ...(use.failed ? [t("featureUse.failed", { count: use.failed })] : []), formatListTime(use.lastAt)].join(" · ")}
      </span>}
    </SettingRow>
  );
}

function UseLists({ rows, unusedLabel, usedLabel, actions }: { rows: Row[]; unusedLabel: string; usedLabel: string; actions?: React.ReactNode }) {
  const used = rows.filter((row) => row.use).sort((a, b) => b.use!.count - a.use!.count);
  const unused = rows.filter((row) => !row.use);
  return <>
    <SettingsGroup label={`${unusedLabel} (${unused.length})`} block="feature-unused">
      <SettingsRows>
        {unused.length ? unused.map((row) => <UseRow key={row.id} row={row} />) : <SettingsEmptyRow>{t("featureUse.allUsed")}</SettingsEmptyRow>}
      </SettingsRows>
    </SettingsGroup>
    <SettingsGroup label={`${usedLabel} (${used.length})`} block="feature-used" actions={actions}>
      <SettingsRows>
        {used.length ? used.map((row) => <UseRow key={row.id} row={row} />) : <SettingsEmptyRow>{t("featureUse.noneUsed")}</SettingsEmptyRow>}
      </SettingsRows>
    </SettingsGroup>
  </>;
}

function usePersonRows(person: PersonFeatureCounts): Row[] {
  const { ctx, place } = useSettingsShell();
  const skillBurger = useFeature("skillBurger");
  const shown = new Set<SettingsPageId>(visiblePages({ ...ctx, advanced: true }).map((page) => page.id));
  return PERSON_FEATURES.flatMap((id): Row[] => {
    const use = person[id];
    if (!id.startsWith("settings.")) {
      const [area, label] = FEATURES[id as AppFeature];
      return id === "skillBurgers" && !skillBurger ? [] : [{ id, title: t(label), area: t(AREA[area]), use }];
    }
    const page = SETTINGS_PAGES.find((candidate) => `settings.${candidate.id}` === id);
    return page && shown.has(page.id) ? [{ id, title: pageLabel(page, place, ctx.desktop), area: t("sidebar.menu.settings"), advanced: ADVANCED_PAGES.includes(page.id), use }] : [];
  });
}

type Change = { on?: boolean; person?: PersonFeatureCounts };

function Report({ report, saving, save }: { report: Extract<FeatureUseReport, { here: true }>; saving: boolean; save: (change: Change) => Promise<boolean> }) {
  const [who, setWho] = useState<"person" | "bots">("person");
  const [cleared, setCleared] = useState<PersonFeatureCounts | null>(null);
  const person = usePersonRows(report.person);
  const clear = async () => {
    const before = report.person;
    if (await save({ person: {} })) setCleared(before);
  };
  const undo = async () => { if (cleared && await save({ person: cleared })) setCleared(null); };
  return <>
    <div className="flex">
      <Segmented value={who} onChange={setWho} label={t("featureUse.who")}
        options={[{ value: "person", label: t("featureUse.who.person") }, { value: "bots", label: t("featureUse.who.bots") }]} />
    </div>
    {who === "person"
      ? <UseLists rows={person} unusedLabel={t("featureUse.unused")} usedLabel={t("featureUse.used")}
          actions={cleared ? <button type="button" className="ui-button" disabled={saving} onClick={() => void undo()}>{t("featureUse.undo")}</button>
            : Object.keys(report.person).length > 0 && <button type="button" className="ui-button" disabled={saving} onClick={() => void clear()}>{t("featureUse.clear")}</button>} />
      : <UseLists rows={BOT_ABILITIES.map((id) => ({ id, title: t(ABILITIES[id]), use: report.bots[id] }))} unusedLabel={t("featureUse.bots.unused")} usedLabel={t("featureUse.bots.used")} />}
  </>;
}

export function FeatureUse() {
  const [report, setReport] = useState<FeatureUseReport | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [unread, setUnread] = useState(false);
  const { ctx, place } = useSettingsShell();
  const load = useCallback(() => {
    void readFeatureUse().then((next) => { setReport(next); setUnread(false); }).catch(() => setUnread(true));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);
  if (!report) return unread && ctx.here ? <SettingsUnreachable place={place.name} onRetry={load} /> : null;
  if (!report.here) return null;
  const save = async (change: Change): Promise<boolean> => {
    setSaving(true);
    setError(false);
    try {
      setReport(await saveFeatureUse(change));
      return true;
    } catch {
      setError(true);
      return false;
    } finally {
      setSaving(false);
    }
  };
  return <>
    <SettingsGroup block="feature-use">
      <SettingsRows>
        <SettingRow title={t("featureUse.title")} subtitle={t("featureUse.line")} message={error ? <p role="alert" className="text-danger">{t("settings.features.error")}</p> : null}>
          <Switch data-feature-switch="featureUse" checked={report.on} aria-label={t("featureUse.title")} disabled={saving} onClick={() => void save({ on: !report.on })} className="disabled:cursor-wait disabled:opacity-50" />
        </SettingRow>
      </SettingsRows>
    </SettingsGroup>
    {report.on && <Report report={report} saving={saving} save={save} />}
  </>;
}
