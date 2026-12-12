import { ScrollView, StyleSheet, Text, View } from "react-native";

import { useFtbot } from "../state/ftbot.tsx";
import { connectionSummary, routeHost, routeKind } from "../ui/connection-line.ts";
import { listStyles, Row, Section } from "../ui/list.tsx";
import { type, useTheme } from "../ui/theme.ts";

export default function ConnectionScreen() {
  const theme = useTheme();
  const { pairing, status } = useFtbot();
  const routes = pairing?.routes ?? [];
  const current = status?.kind === "open" ? status.route : null;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={listStyles.screen}>
      <Section>
        <Row label="Computer" value={pairing?.name ?? "—"} />
        <Row label="Status" value={connectionSummary(status)} />
        <Row label="Paired" value={pairing ? new Date(pairing.pairedAt).toLocaleDateString() : "—"} last />
      </Section>

      {routes.length > 0 ? (
        <Section title="Ways to reach the computer" footer="FTbot tries the same network first, then the relay. The relay passes on encrypted data it cannot read.">
          {routes.map((route, index) => (
            <View key={route} style={[listStyles.row, { borderBottomColor: theme.border, borderBottomWidth: index === routes.length - 1 ? 0 : StyleSheet.hairlineWidth }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[type.body, { color: theme.text }]}>{routeKind(route) === "relay" ? "Relay" : "Same network"}</Text>
                <Text style={[type.footnote, { color: theme.muted }]} numberOfLines={1} selectable>{routeHost(route)}</Text>
              </View>
              {route === current ? <Text style={[type.footnote, { color: theme.ok }]}>In use</Text> : null}
            </View>
          ))}
        </Section>
      ) : null}
    </ScrollView>
  );
}
