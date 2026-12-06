import { DatePicker, Host } from "@expo/ui/swift-ui";
import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";

import {
  WIDGET_WEEKDAYS, widgetFieldOptions, widgetString, widgetTakesOther,
  type WidgetField, type WidgetOther, type WidgetValues,
} from "../../../../packages/phone-protocol/src/widget.ts";
import { type, useTheme } from "./theme.ts";

const DAY_NAMES: Record<string, string> = { mon: "M", tue: "T", wed: "W", thu: "T", fri: "F", sat: "S", sun: "S" };
const KEYBOARDS = { number: "decimal-pad", email: "email-address", tel: "phone-pad", url: "url", text: "default" } as const;

const pad = (n: number) => String(n).padStart(2, "0");
const toDate = (value: string, kind: "date" | "time"): Date => {
  const now = new Date();
  if (kind === "date") {
    const [y, m, d] = value.split("-").map(Number);
    return y && m && d ? new Date(y, m - 1, d) : now;
  }
  const [h, min] = value.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(min) ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, min) : now;
};
const fromDate = (date: Date, kind: "date" | "time") =>
  kind === "date" ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` : `${pad(date.getHours())}:${pad(date.getMinutes())}`;

export interface WidgetFormProps {
  fields: WidgetField[];
  values: WidgetValues;
  other: WidgetOther;
  disabled: boolean;
  onValue(name: string, value: string | boolean): void;
  onOther(name: string, text: string | undefined): void;
}

export function WidgetForm({ fields, values, other, disabled, onValue, onOther }: WidgetFormProps) {
  return (
    <View style={{ gap: 14 }}>
      {fields.map((field) => (
        <FieldView
          key={field.name}
          field={field}
          value={values[field.name]}
          other={other[field.name]}
          disabled={disabled || field.node.disabled === true}
          onValue={(value) => onValue(field.name, value)}
          onOther={(text) => onOther(field.name, text)}
        />
      ))}
    </View>
  );
}

function FieldView({ field, value, other, disabled, onValue, onOther }: {
  field: WidgetField;
  value: string | boolean | undefined;
  other: string | undefined;
  disabled: boolean;
  onValue(value: string | boolean): void;
  onOther(text: string | undefined): void;
}) {
  const theme = useTheme();
  const text = typeof value === "string" ? value : "";
  const label = field.node.required === true ? `${field.label} *` : field.label;
  const title = <Text style={[type.footnote, { color: theme.muted, fontWeight: "600" }]}>{label}</Text>;
  const input = (props: { value: string; onChangeText(text: string): void; placeholder?: string; multiline?: boolean; keyboard?: keyof typeof KEYBOARDS; label: string }) => (
    <TextInput
      value={props.value}
      onChangeText={props.onChangeText}
      placeholder={props.placeholder}
      placeholderTextColor={theme.faint}
      editable={!disabled}
      multiline={props.multiline}
      keyboardType={KEYBOARDS[props.keyboard ?? "text"]}
      accessibilityLabel={props.label}
      style={[styles.input, props.multiline && styles.multiline, { color: theme.text, backgroundColor: theme.background, borderColor: theme.border }]}
    />
  );

  switch (field.type) {
    case "Checkbox":
      return (
        <View style={styles.switchRow}>
          <Text style={[type.body, { color: theme.text, flex: 1 }]}>{label}</Text>
          <Switch value={value === true} onValueChange={onValue} disabled={disabled} accessibilityLabel={field.label} />
        </View>
      );
    case "Input":
    case "Textarea":
      return (
        <View style={styles.field}>
          {title}
          {input({
            value: text, onChangeText: onValue, label: field.label,
            placeholder: widgetString(field.node, "placeholder"),
            multiline: field.type === "Textarea",
            keyboard: (widgetString(field.node, "inputType") ?? "text") as keyof typeof KEYBOARDS,
          })}
        </View>
      );
    case "DatePicker":
    case "TimePicker": {
      const kind = field.type === "DatePicker" ? "date" : "time";
      const min = widgetString(field.node, "min");
      const max = widgetString(field.node, "max");
      return (
        <View style={styles.switchRow}>
          <Text style={[type.body, { color: theme.text, flex: 1 }]}>{label}</Text>
          <Host matchContents={{ horizontal: true }} alignment="trailing" style={styles.picker} colorScheme={theme.dark ? "dark" : "light"} pointerEvents={disabled ? "none" : "auto"}>
            <DatePicker
              selection={toDate(text, kind)}
              displayedComponents={[kind === "date" ? "date" : "hourAndMinute"]}
              range={kind === "date" ? { start: min ? toDate(min, "date") : undefined, end: max ? toDate(max, "date") : undefined } : undefined}
              onDateChange={(date) => onValue(fromDate(date, kind))}
            />
          </Host>
        </View>
      );
    }
    case "DayPicker": {
      const picked = new Set(text.split(",").filter(Boolean));
      const toggle = (day: string) => {
        const next = new Set(picked);
        if (next.has(day)) next.delete(day);
        else next.add(day);
        onValue(WIDGET_WEEKDAYS.filter((one) => next.has(one)).join(","));
      };
      return (
        <View style={styles.field}>
          {title}
          <View style={styles.days}>
            {WIDGET_WEEKDAYS.map((day) => {
              const on = picked.has(day);
              return (
                <Pressable
                  key={day}
                  accessibilityRole="button"
                  accessibilityLabel={day}
                  accessibilityState={{ selected: on, disabled }}
                  disabled={disabled}
                  onPress={() => toggle(day)}
                  style={[styles.day, { backgroundColor: on ? theme.accent : theme.background, borderColor: theme.border }]}
                >
                  <Text style={[type.body, { color: on ? theme.accentText : theme.text, fontWeight: "600" }]}>{DAY_NAMES[day]}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      );
    }
    default: {
      const options = widgetFieldOptions(field.node);
      const takesOther = widgetTakesOther(field.node);
      const choosingOther = other !== undefined;
      const row = (key: string, name: string, on: boolean, onPress: () => void) => (
        <Pressable
          key={key}
          accessibilityRole="button"
          accessibilityLabel={name}
          accessibilityState={{ selected: on, disabled }}
          disabled={disabled}
          onPress={onPress}
          style={({ pressed }) => [styles.choice, { backgroundColor: theme.background, borderColor: on ? theme.text : theme.border, opacity: pressed ? 0.6 : 1 }]}
        >
          <Text style={[type.body, { color: theme.text, flex: 1 }]}>{name}</Text>
          {on ? <SymbolView name="checkmark" size={14} weight="semibold" tintColor={theme.text} /> : null}
        </Pressable>
      );
      return (
        <View style={styles.field}>
          {title}
          {options.map((option) =>
            row(option.value, option.label, !choosingOther && text === option.value, () => {
              onOther(undefined);
              onValue(text === option.value && field.type !== "RadioGroup" ? "" : option.value);
            }),
          )}
          {takesOther ? row("__other", "Other", choosingOther, () => {
            onValue("");
            onOther(choosingOther ? undefined : "");
          }) : null}
          {choosingOther ? input({ value: other, onChangeText: onOther, placeholder: "Your answer", label: `${field.label}, your answer` }) : null}
        </View>
      );
    }
  }
}

const styles = StyleSheet.create({
  field: { gap: 6 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  input: { minHeight: 44, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12, paddingVertical: 10, fontSize: 17 },
  multiline: { minHeight: 88, textAlignVertical: "top" },
  picker: { height: 36 },
  days: { flexDirection: "row", gap: 6 },
  day: { flex: 1, aspectRatio: 1, maxWidth: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  choice: { minHeight: 44, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8 },
});
