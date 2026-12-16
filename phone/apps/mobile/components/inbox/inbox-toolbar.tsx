import { useLingui } from "@lingui/react/macro";
import { Stack, useRouter } from "expo-router";
import { usePaired } from "../../lib/ftbot/paired";

/** Room the bottom toolbar takes when it sits under the list rather than in the header rail. */
export const INBOX_TOOLBAR_ROOM = 52;

/** The home screen's bottom toolbar beside the Liquid Glass header: integrations. */
export function InboxToolbar() {
  const { t } = useLingui();
  const router = useRouter();
  const paired = usePaired();
  return (
    <Stack.Toolbar placement="bottom">
      <Stack.Toolbar.Spacer />
      {paired ? null : (
        <Stack.Toolbar.Button
          icon="puzzlepiece.extension"
          accessibilityLabel={t`Integrations`}
          onPress={() => router.push("/integrations")}
        />
      )}
    </Stack.Toolbar>
  );
}
