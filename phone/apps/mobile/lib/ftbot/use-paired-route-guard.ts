import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { Alert } from "react-native";
import { pairedRedirect, usePaired } from "./paired";

let explaining = false;

/** Keeps a paired phone off screens FTbot has no counterpart for, however it got there: a menu, a link or a notification. */
export function usePairedRouteGuard(pathname: string) {
  const paired = usePaired();
  const router = useRouter();
  const { t } = useLingui();
  useEffect(() => {
    if (!paired) return;
    const target = pairedRedirect(pathname);
    if (!target) return;
    router.dismissTo(target);
    if (target !== "/" || explaining) return;
    explaining = true;
    const done = () => {
      explaining = false;
    };
    Alert.alert(t`Not on this iPhone yet`, t`Open this in FTbot on the computer.`, [{ text: t`OK`, onPress: done }], {
      onDismiss: done,
    });
  }, [paired, pathname, router, t]);
}
