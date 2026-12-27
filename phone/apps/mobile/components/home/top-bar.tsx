import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useComputerLink } from "../../lib/home/computer-link";
import { PillButton } from "./kit";

export function TopBar({ children }: { children?: ReactNode }) {
  const { t } = useLingui();
  const router = useRouter();
  const { name } = useComputerLink();
  return (
    <View style={styles.bar}>
      <PillButton
        icon={{ ios: "sidebar.left", android: "albums-outline" }}
        label={name || t`Workspace`}
        trailing={{ ios: "chevron.down", android: "chevron-down" }}
        onPress={() => router.push("/workspace")}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
});
