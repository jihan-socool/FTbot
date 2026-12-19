import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { type ReactNode, useDeferredValue } from "react";
import { Pressable, Text, View } from "react-native";
import { EVERYDAY_BODY_IDS, pickedBody, shownBody, type BotBodyId } from "../../lib/ftbot/desktop-look/bot-body";
import { MAUS_COLOR_NAMES, MAUS_COLORS, type MausColor } from "../../lib/ftbot/desktop-look/colors";
import { engineBody } from "../../lib/ftbot/desktop-look/object-bodies";
import { isPlanetBody, PLANET_BODIES } from "../../lib/ftbot/desktop-look/planet-bodies";
import { useMobileTokens } from "../../lib/native/native";
import { DesktopMascot } from "./desktop-bot-avatar";

export function desktopBodyName(id: BotBodyId): string {
  return isPlanetBody(id) ? PLANET_BODIES[id].name : (engineBody(id)?.name ?? id);
}

export function DesktopLookPicker({
  color,
  body,
  disabled = false,
  onChange,
}: {
  color: MausColor;
  body: BotBodyId | null;
  disabled?: boolean;
  onChange: (color: MausColor, body: BotBodyId | null) => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const shown = shownBody(body, color);
  const drawn = useDeferredValue(true, false);
  return (
    <View style={{ gap: 20 }}>
      <View>
        <Label>{t`Shape`}</Label>
        <View accessibilityRole="radiogroup" style={grid}>
          {EVERYDAY_BODY_IDS.map((id) => (
            <Choice
              key={id}
              disabled={disabled}
              label={desktopBodyName(id)}
              selected={shown === id}
              onPress={() => onChange(color, pickedBody(id, color))}
            >
              {drawn ? <DesktopMascot look={{ color, body: id }} size={40} /> : <View style={{ width: 40, height: 40 }} />}
            </Choice>
          ))}
        </View>
      </View>
      <View>
        <Label>{t`Color`}</Label>
        <View accessibilityRole="radiogroup" style={grid}>
          {MAUS_COLOR_NAMES.map((option, index) => {
            const selected = option === color;
            return (
              <Pressable
                key={option}
                accessibilityRole="radio"
                accessibilityLabel={t`Color ${ph({ number: index + 1 })}`}
                accessibilityState={{ checked: selected, disabled }}
                disabled={disabled}
                onPress={() => onChange(option, body)}
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  padding: 3,
                  borderWidth: 2,
                  borderColor: selected ? tokens.foreground : "transparent",
                }}
              >
                <View
                  style={{
                    flex: 1,
                    borderRadius: 20,
                    backgroundColor: MAUS_COLORS[option],
                    borderWidth: 1,
                    borderColor: tokens.border,
                  }}
                />
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const grid = {
  flexDirection: "row",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: 10,
} as const;

function Label({ children }: { children: string }) {
  const tokens = useMobileTokens();
  return <Text style={{ color: tokens.mutedForeground, fontSize: 14, marginBottom: 8 }}>{children}</Text>;
}

function Choice({
  disabled,
  label,
  selected,
  onPress,
  children,
}: {
  disabled: boolean;
  label: string;
  selected: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const tokens = useMobileTokens();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        padding: 4,
        borderRadius: 14,
        borderWidth: 2,
        borderColor: selected ? tokens.foreground : "transparent",
      }}
    >
      {children}
    </Pressable>
  );
}
