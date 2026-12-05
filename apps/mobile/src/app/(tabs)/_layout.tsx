import { NativeTabs } from "expo-router/native-tabs";

import { openAsks } from "../../lib/model.ts";
import { useFtbot } from "../../state/ftbot.tsx";

export default function TabsLayout() {
  const { model } = useFtbot();
  const { asks, waiting: bots } = openAsks(model);
  const waiting = asks.length + bots.length;
  return (
    <NativeTabs>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Bots</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "bubble.left.and.bubble.right", selected: "bubble.left.and.bubble.right.fill" }} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="inbox">
        <NativeTabs.Trigger.Label>Needs you</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "tray", selected: "tray.fill" }} />
        {waiting > 0 ? <NativeTabs.Trigger.Badge>{String(waiting)}</NativeTabs.Trigger.Badge> : null}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "gearshape", selected: "gearshape.fill" }} />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
