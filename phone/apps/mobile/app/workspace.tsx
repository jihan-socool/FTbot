import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { Card, GroupHead, LineRow, Tag } from "../components/home/kit";
import { SubPage } from "../components/home/page";
import { NativeSymbol } from "../components/native/native-symbol";
import { useComputerLink } from "../lib/home/computer-link";
import { useHomePalette } from "../lib/home/palette";
import { usePairedBots } from "../lib/home/roster-query";

export default function Workspace() {
  const { t } = useLingui();
  const palette = useHomePalette();
  const router = useRouter();
  const link = useComputerLink();
  const { bots } = usePairedBots();
  return (
    <SubPage>
      <Card style={styles.computer}>
        <View style={[styles.mark, { backgroundColor: palette.accentTint }]}>
          <NativeSymbol ios="desktopcomputer" android="desktop-outline" size={25} color={palette.accent} />
        </View>
        <View style={styles.fill}>
          <Text style={[styles.name, { color: palette.text }]}>{link.name}</Text>
          {bots ? <Text style={[styles.about, { color: palette.muted }]}>{t`Assistants: ${bots.length}`}</Text> : null}
        </View>
        <Tag label={link.label} tone={link.online ? "green" : "quiet"} />
      </Card>
      <GroupHead title={t`Conversations`} />
      <LineRow first icon={{ ios: "bubble.left.and.bubble.right", android: "chatbubbles-outline" }} title={t`All conversations`} onPress={() => router.push("/chats")} />
      <LineRow icon={{ ios: "magnifyingglass", android: "search" }} title={t`Search`} onPress={() => router.push("/search")} />
      <LineRow icon={{ ios: "plus", android: "add" }} title={t`New bot`} onPress={() => router.push("/new-bot")} />
      <GroupHead title={t`Device and settings`} />
      <LineRow
        first
        icon={{ ios: "iphone", android: "phone-portrait-outline" }}
        title={t`Paired computer`}
        detail={t`Pair with another computer, or forget this one`}
        onPress={() => router.push("/pair")}
      />
      <LineRow icon={{ ios: "gearshape", android: "settings-outline" }} title={t`Settings`} detail={t`Notifications, appearance, language and usage`} onPress={() => router.push("/account")} />
    </SubPage>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  computer: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: 8 },
  mark: { width: 52, height: 56, borderRadius: 14, alignItems: "center", justifyContent: "center" },
  name: { fontSize: 18, lineHeight: 23, fontWeight: "700" },
  about: { fontSize: 14, lineHeight: 19, marginTop: 3 },
});
