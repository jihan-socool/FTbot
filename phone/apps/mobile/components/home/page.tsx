import type { ReactNode } from "react";
import { RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useHomePalette } from "../../lib/home/palette";
import { useContentBottomInset } from "../../lib/layout/content-bottom-inset";
import { useTopBarInset } from "../../lib/layout/floating-header";
import { ThreadEdgeFade } from "../thread/thread-edge-fade";
import { EDGE } from "./kit";
import { Sky } from "./sky";

type Refresh = { refreshing: boolean; onRefresh: () => void };

export function TabPage({ bottomSpace, refresh, children }: { bottomSpace: number; refresh: Refresh; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Page top={insets.top + 6} bottom={bottomSpace + 28} refresh={refresh}>
      {children}
    </Page>
  );
}

export function SubPage({ footer, refresh, children }: { footer?: ReactNode; refresh?: Refresh; children: ReactNode }) {
  const top = useTopBarInset();
  const bottom = useContentBottomInset();
  const lift = Math.max(bottom, 14);
  return (
    <Page
      top={top + 8}
      bottom={bottom + (footer ? 96 : 28)}
      refresh={refresh}
      footer={
        footer ? (
          <>
            <ThreadEdgeFade edge="bottom" style={{ height: lift + 74 }} />
            <View style={[styles.footer, { bottom: lift }]}>{footer}</View>
          </>
        ) : null
      }
    >
      {children}
    </Page>
  );
}

function Page({ top, bottom, refresh, footer, children }: { top: number; bottom: number; refresh?: Refresh; footer?: ReactNode; children: ReactNode }) {
  const { tokens } = useHomePalette();
  return (
    <View style={[styles.fill, { backgroundColor: tokens.background }]}>
      <Sky />
      <ScrollView
        style={styles.fill}
        contentContainerStyle={{ paddingTop: top, paddingBottom: bottom }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={refresh ? <RefreshControl {...refresh} tintColor={tokens.mutedForeground} /> : undefined}
      >
        <View style={styles.column}>{children}</View>
      </ScrollView>
      {footer}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  column: { width: "100%", maxWidth: 560, alignSelf: "center", paddingHorizontal: EDGE },
  footer: { position: "absolute", left: EDGE, right: EDGE, flexDirection: "row" },
});
