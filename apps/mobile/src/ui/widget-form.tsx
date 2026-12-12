import { DatePicker, Host } from "@expo/ui/swift-ui";
import { datePickerStyle } from "@expo/ui/swift-ui/modifiers";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";

import {
  WIDGET_WEEKDAYS, widgetFieldOptions, widgetNumber, widgetString, widgetTakesOther,
  type WidgetField, type WidgetOther, type WidgetValues,
} from "../../../../packages/phone-protocol/src/widget.ts";
import { type, useTheme } from "./theme.ts";
import { useCovered } from "./lock.ts";
import { snapTime } from "./time.ts";

const DAY_NAMES: Record<string, string> = { mon: "M", tue: "T", wed: "W", thu: "T", fri: "F", sat: "S", sun: "S" };
const KEYBOARDS = { number: "decimal-pad", email: "email-address", tel: "phone-pad", url: "url", text: "default" } as const;

const pad = (n: number) => String(n).padStart(2, "0");
export const toDate = (value: string, kind: "date" | "time"): Date => {
  const now = new Date();
  if (kind === "date") {
    const [y, m, d] = value.split("-").map(Number);
    return y && m && d ? new Date(y, m - 1, d) : now;
  }
  const [h, min] = value.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(min) ? new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, min) : now;
};
export const fromDate = (date: Date, kind: "date" | "time") =>
  kind === "date" ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` : `${pad(date.getHours())}:${pad(date.getMinutes())}`;
/** SwiftUI traps on a range whose start is after its end, as a time range can be on a daylight-saving day. */
const pickerRange = (kind: "date" | "time", min?: string, max?: string) => {
  const start = min ? toDate(min, kind) : undefined;
  const end = max ? toDate(max, kind) : undefined;
  return start && end && start > end ? undefined : { start, end };
};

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
    case "TimePicker":
      return (
        <DateField
          kind={field.type === "DatePicker" ? "date" : "time"}
          label={label}
          value={text}
          min={widgetString(field.node, "min")}
          max={widgetString(field.node, "max")}
          step={widgetNumber(field.node, "step")}
          clearable={field.node.clearable === true}
          disabled={disabled}
          onValue={onValue}
        />
      );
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
  pill: { minHeight: 36, borderRadius: 10, paddingHorizontal: 12, justifyContent: "center" },
  sheet: { flex: 1, paddingHorizontal: 16, paddingTop: 12, gap: 12 },
  sheetBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44 },
  days: { flexDirection: "row", gap: 6 },
  day: { flex: 1, aspectRatio: 1, maxWidth: 44, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  choice: { minHeight: 44, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8 },
});

const shown = (value: string, kind: "date" | "time") =>
  value
    ? kind === "date"
      ? toDate(value, "date").toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })
      : toDate(value, "time").toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : kind === "date" ? "Pick a date" : "Pick a time";

// @expo/ui 58.0.29: a Host inside the inverted chat list draws away from its row once the list moves, so the picker opens in a sheet.
export function DateField({ kind, label, value, min, max, step, clearable, disabled, onValue }: {
  kind: "date" | "time";
  label: string;
  value: string;
  min?: string;
  max?: string;
  step?: number;
  clearable: boolean;
  disabled: boolean;
  onValue(value: string): void;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const covered = useCovered();
  const show = () => {
    const now = fromDate(new Date(), kind);
    setDraft(value || (kind === "time" ? snapTime(now, min, max, step) : now));
    setOpen(true);
  };
  return (
    <View style={styles.switchRow}>
      <Text style={[type.body, { color: theme.text, flex: 1 }]}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${shown(value, kind)}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={show}
        style={({ pressed }) => [styles.pill, { backgroundColor: theme.surfaceRaised, opacity: pressed ? 0.6 : 1 }]}
      >
        <Text style={[type.body, { color: value ? theme.text : theme.faint }]}>{shown(value, kind)}</Text>
      </Pressable>
      {clearable && value && !disabled ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Clear ${label}`} hitSlop={8} onPress={() => onValue("")}>
          <SymbolView name="xmark.circle.fill" size={20} tintColor={theme.faint} />
        </Pressable>
      ) : null}
      <Modal visible={open && !covered} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        <View style={[styles.sheet, { backgroundColor: theme.background }]}>
          <View style={styles.sheetBar}>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setOpen(false)}>
              <Text style={[type.body, { color: theme.accent }]}>Cancel</Text>
            </Pressable>
            <Text style={[type.headline, { color: theme.text }]}>{label}</Text>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => { onValue(kind === "time" ? snapTime(draft, min, max, step) : draft); setOpen(false); }}>
              <Text style={[type.body, { color: theme.accent, fontWeight: "600" }]}>Done</Text>
            </Pressable>
          </View>
          <Host matchContents={{ vertical: true }} colorScheme={theme.dark ? "dark" : "light"}>
            <DatePicker
              selection={toDate(draft, kind)}
              displayedComponents={[kind === "date" ? "date" : "hourAndMinute"]}
              range={pickerRange(kind, min, max)}
              onDateChange={(date) => setDraft(fromDate(date, kind))}
              modifiers={[datePickerStyle(kind === "date" ? "graphical" : "wheel")]}
            />
          </Host>
        </View>
      </Modal>
    </View>
  );
}
