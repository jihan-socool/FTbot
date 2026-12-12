import { useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, RefreshControl, ScrollView, Text, View } from "react-native";

import { readSignedInSites, signOutOfSite, siteDetail, type SignedInSites } from "../../../lib/browser-sites.ts";
import { useFtbot } from "../../../state/ftbot.tsx";
import { listStyles, Row, Section } from "../../../ui/list.tsx";
import { type, useTheme } from "../../../ui/theme.ts";

const message = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export default function SignedInSitesScreen() {
  const theme = useTheme();
  const { botId } = useLocalSearchParams<{ botId: string }>();
  const { status, api } = useFtbot();
  const open = status?.kind === "open";
  const [sites, setSites] = useState<SignedInSites | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setSites(await readSignedInSites(api, botId));
      setError(null);
    } catch (cause) {
      setError(message(cause));
    }
  }, [api, botId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const signOut = (site: string | null) =>
    Alert.alert(site ? `Sign out of ${site}?` : "Sign out of every site?", "The bot will need you to sign in again before it can use it.", [
      { text: "Cancel", style: "cancel" },
      { text: "Sign out", style: "destructive", onPress: () => void signOutOfSite(api, botId, site).then(setSites, (cause: unknown) => Alert.alert("Not signed out", message(cause))) },
    ]);

  const list = sites?.sites ?? [];

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={listStyles.screen}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
    >
      {error ? <Text style={[type.body, { color: theme.danger, paddingHorizontal: 32 }]}>{error}</Text> : null}
      {!sites && !error ? <View style={{ paddingTop: 40 }}><ActivityIndicator /></View> : null}
      {sites && list.length === 0 ? (
        <Text style={[type.body, { color: theme.muted, paddingHorizontal: 32 }]}>The bot's browser is not signed in to any site. Open its browser, take over, and sign in.</Text>
      ) : null}
      {list.length > 0 ? (
        <Section title="Signed in" footer="Sites that keep a sign-in in this bot's browser. Signing out removes it from the browser on the computer.">
          {list.map((item, index) => (
            <Row key={item.site} label={item.site} value={siteDetail(item)} onPress={open ? () => signOut(item.site) : undefined} last={index === list.length - 1} />
          ))}
        </Section>
      ) : null}
      {list.length > 1 ? (
        <Section>
          <Row label="Sign out of every site" tint={theme.danger} onPress={() => signOut(null)} disabled={!open} last />
        </Section>
      ) : null}
    </ScrollView>
  );
}
