// One bot's current conversation: messages arrive live, approvals are answered in place, and the composer sends.
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActionSheetIOS, ActivityIndicator, Alert, FlatList, Image, Keyboard, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "expo-symbols";

import { botStatus, type ChatRow, chatRows, contextUse, currentStep, firstUnread, messageText, openChats, pinnedMessage, quietRow, threadWorking, visibleMessages, type WireMessage } from "../../lib/model.ts";
import { modelLabel, threadModel } from "../../lib/models.ts";
import { useFtbot } from "../../state/ftbot.tsx";
import { BotAvatar, ConnectionBanner, MessageBubble, OutgoingBubble, TimeLine, UnreadLine, WorkingRow, type MessageActions } from "../../ui/components.tsx";
import { GlassPill } from "../../ui/glass.tsx";
import { MenuView } from "@expo/ui/community/menu";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { File } from "expo-file-system";
import { FILE_MAX_BYTES } from "../../../../../packages/phone-protocol/src/upload-limits.ts";
import { fromBase64 } from "../../core/bytes.ts";
import { attachmentTagLines, composeMessage, pictureType, withExtension, type Attached } from "../../lib/attachments.ts";
import { loadDrafts, saveDraft } from "../../lib/draft-store.ts";
import { outboxOwner } from "../../lib/outbox-store.ts";
import { useCovered } from "../../ui/lock.ts";
import { type, useTheme } from "../../ui/theme.ts";
import { t } from "../../ui/i18n.ts";

interface Picked {
  kind: "image" | "file";
  name: string;
  mime: string;
  uri: string;
  size?: number;
  read(): Promise<Uint8Array>;
}

export default function ChatScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { botId } = useLocalSearchParams<{ botId: string }>();
  const router = useRouter();
  const { pairing, model, engines, status, outbox, upload, loadThread, send, retrySend, discardSend, edit, react, stop, answer, press, markRead, retry, newChat, switchChat, patchChat, deleteChat, sendQueuedNow, removeQueued } = useFtbot();
  const [editing, setEditing] = useState<{ threadId: string; messageId: string; draft: string; tags: string[] } | null>(null);
  const [selecting, setSelecting] = useState<string | null>(null);
  const covered = useCovered();
  const [attachedBy, setAttachedBy] = useState<Record<string, Attached[]>>({});
  const bot = model.bots.find((item) => item.id === botId);
  // A new chat stays on the phone until its first message, as on the desktop: leaving it leaves nothing behind.
  const [fresh, setFresh] = useState(false);
  const threadId = bot?.threadId;
  const editingHere = editing !== null && !fresh && editing.threadId === threadId;
  const messages = fresh ? [] : threadId ? visibleMessages(model, threadId) : undefined;
  const [loadError, setLoadError] = useState<string | null>(null);
  const drafts = useRef<Record<string, string>>({});
  const draftKey = fresh ? "new" : threadId ?? "";
  const shownKey = useRef(draftKey);
  shownKey.current = draftKey;
  const attached = attachedBy[draftKey] ?? [];
  const setAttached = (change: (items: Attached[]) => Attached[], key = draftKey) =>
    setAttachedBy((all) => ({ ...all, [key]: change(all[key] ?? []) }));
  const uploading = attached.some((item) => !item.path && !item.error);
  const ready = attached.filter((item) => item.path);
  const owner = pairing ? outboxOwner(pairing) : null;
  const [draft, setDraftText] = useState("");
  const keep = (key: string, text: string) => {
    if (owner && botId) saveDraft(owner, `${botId}:${key}`, text);
  };
  const setDraft = (text: string, saved = true) => {
    drafts.current[draftKey] = text;
    setDraftText(text);
    if (saved) keep(draftKey, text);
  };
  useEffect(() => {
    setDraftText(drafts.current[draftKey] ?? "");
  }, [draftKey]);
  useEffect(() => {
    if (!owner || !botId) return;
    let current = true;
    const prefix = `${botId}:`;
    void loadDrafts(owner).then((saved) => {
      if (!current) return;
      for (const [key, text] of Object.entries(saved)) {
        if (key.startsWith(prefix)) drafts.current[key.slice(prefix.length)] ??= text;
      }
      setDraftText(drafts.current[shownKey.current] ?? "");
    });
    return () => {
      current = false;
    };
  }, [owner, botId]);
  const [sending, setSending] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadedFor = useRef<string | null>(null);
  const headerHeight = useHeaderHeight();
  const [keyboardUp, setKeyboardUp] = useState(false);
  const list = useRef<FlatList<ChatRow>>(null);
  const [scrolledUp, setScrolledUp] = useState(false);
  const [barHeight, setBarHeight] = useState(0);

  useEffect(() => {
    const show = Keyboard.addListener("keyboardWillShow", () => setKeyboardUp(true));
    const hide = Keyboard.addListener("keyboardWillHide", () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const open = status?.kind === "open";

  useEffect(() => {
    if (!threadId || !open || loadedFor.current === threadId) return;
    loadedFor.current = threadId;
    loadThread(threadId).then(() => setLoadError(null), (error: unknown) => {
      loadedFor.current = null;
      setLoadError(error instanceof Error ? error.message : String(error));
    });
  }, [threadId, open, loadThread]);

  useEffect(() => {
    if (bot) markRead(bot);
  }, [bot?.id, messages?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (messages ? messages.filter((message) => !quietRow(message)) : []), [messages]);
  // Where the person stopped reading, fixed when the chat opens so the line stays put while they read.
  const unreadAt = useRef<{ threadId: string; id: string | null } | null>(null);
  if (threadId && messages && unreadAt.current?.threadId !== threadId) {
    const unread = bot?.tasks?.find((task) => task.threadId === threadId)?.unread ?? bot?.unread;
    unreadAt.current = { threadId, id: unread ? firstUnread(shown) : null };
  }
  // Newest at the bottom: the list is inverted, so it gets the rows newest first.
  const outgoing = useMemo(() => (fresh || !threadId ? [] : outbox.filter((item) => item.threadId === threadId)), [outbox, threadId, fresh]);
  const rows = useMemo(() => chatRows(shown, fresh ? null : unreadAt.current?.id, outgoing).reverse(), [shown, fresh, outgoing]);

  const attach = (picked: Picked[]) => {
    const key = draftKey;
    const queued = picked.map((item) => {
      const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      setAttached((items) => [...items, { id, kind: item.kind, name: item.name, mime: item.mime, uri: item.uri }], key);
      return { item, settle: (change: Partial<Attached>) => setAttached((items) => items.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)), key) };
    });
    void (async () => {
      for (const { item, settle } of queued) {
        if ((item.size ?? 0) > FILE_MAX_BYTES) {
          settle({ error: t("Larger than 100 MB.") });
          continue;
        }
        let bytes: Uint8Array;
        try {
          bytes = await item.read();
        } catch {
          settle({ error: t("Could not read it on this phone.") });
          continue;
        }
        const picture = item.kind === "image" ? pictureType(bytes) : undefined;
        const sent = picture ? { kind: "image" as const, name: withExtension(item.name, picture.ext), mime: picture.mime } : { kind: "file" as const, name: item.name, mime: item.mime };
        settle(sent);
        try {
          settle({ path: await upload(bytes, sent.kind, sent.name, sent.mime) });
        } catch (cause) {
          settle({ error: cause instanceof Error ? cause.message : String(cause) });
        }
      }
    })();
  };
  const fromPhotos = (assets: ImagePicker.ImagePickerAsset[]) => attach(assets.map((asset, index) => ({
    kind: "image" as const,
    name: asset.fileName || `Photo ${index + 1}`,
    mime: asset.mimeType || "image/jpeg",
    uri: asset.uri,
    ...(asset.fileSize ? { size: asset.fileSize } : {}),
    read: async () => (asset.base64 ? fromBase64(asset.base64) : new File(asset.uri).bytes()),
  })));
  const pick = async (from: string) => {
    try {
      if (from === "camera") {
        const allowed = await ImagePicker.requestCameraPermissionsAsync();
        if (!allowed.granted) return Alert.alert("Camera is off for FTbot", t("Turn it on in Settings to take photos."));
        const shot = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], base64: true, quality: 0.8 });
        if (!shot.canceled) fromPhotos(shot.assets);
      } else if (from === "photos") {
        const chosen = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], base64: true, quality: 0.8, allowsMultipleSelection: true, selectionLimit: 4, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible });
        if (!chosen.canceled) fromPhotos(chosen.assets);
      } else {
        const chosen = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
        if (!chosen.canceled) {
          attach(chosen.assets.map((asset) => ({
            kind: asset.mimeType?.startsWith("image/") ? "image" as const : "file" as const,
            name: asset.name,
            mime: asset.mimeType || "application/octet-stream",
            uri: asset.uri,
            ...(asset.size ? { size: asset.size } : {}),
            read: () => new File(asset.uri).bytes(),
          })));
        }
      }
    } catch (cause) {
      failed(cause);
    }
  };

  const submit = async () => {
    const typedText = draft.trim();
    if (!bot || (!typedText && (editingHere || !ready.length)) || uploading || sending) return;
    const text = editingHere ? [typedText, ...editing.tags].join("\n\n") : composeMessage(typedText, ready);
    if (editing && editingHere) {
      setSending(true);
      try {
        await edit(bot, editing.threadId, editing.messageId, text);
        setEditing(null);
        setDraft(editing.draft);
      } catch (error) {
        Alert.alert("Not edited", error instanceof Error ? error.message : String(error));
      } finally {
        setSending(false);
      }
      return;
    }
    setAttached((items) => items.filter((item) => item.error));
    if (!fresh) {
      setDraft("");
      await send(bot, text);
      return;
    }
    const typed = draft;
    setSending(true);
    try {
      const created = await newChat(bot);
      if ((drafts.current.new ?? "") !== typed) {
        drafts.current[created] = drafts.current.new ?? "";
        keep(created, drafts.current[created]);
      }
      drafts.current.new = "";
      keep("new", "");
      setFresh(false);
      void send(bot, text, created);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  };

  const actionsFor = (message: WireMessage): MessageActions | undefined => {
    if (!threadId) return undefined;
    const editable = open && !working && message.role === "user" && message.kind === "text" && !message.via;
    return {
      select: setSelecting,
      ...(open ? { react: (emoji: string, on: boolean) => void react(threadId, message.id, emoji, on).catch(failed) } : {}),
      ...(editable ? { edit: (text: string) => {
        setEditing((current) => ({ threadId, messageId: message.id, draft: current?.threadId === threadId ? current.draft : draft, tags: attachmentTagLines(messageText(message) ?? "") }));
        setDraft(text, false);
      } } : {}),
      ...(open && message.kind === "text" ? { pin: {
        pinned: pinned?.id === message.id,
        toggle: () => void patchChat(bot!, threadId, { pinnedMessageId: pinned?.id === message.id ? null : message.id }).catch(failed),
      } } : {}),
    };
  };

  const olderPage = async () => {
    if (!threadId || loadingOlder || !model.more[threadId]) return;
    setLoadingOlder(true);
    try {
      await loadThread(threadId, true);
    } catch {}
    setLoadingOlder(false);
  };

  const status_ = bot ? botStatus(bot) : null;
  const working = !!bot && !fresh && threadWorking(bot, bot.threadId);
  const canSend = (!!draft.trim() || (!editingHere && ready.length > 0)) && !uploading && open && !sending;
  const failed = (error: unknown) => Alert.alert("Not done", error instanceof Error ? error.message : String(error));
  const startChat = () => setFresh(true);
  const pinned = bot && !fresh ? pinnedMessage(model, bot) : undefined;
  const queuedHere = !fresh && threadId ? model.queued[threadId] ?? [] : [];
  const recent = (task: NonNullable<NonNullable<typeof bot>["tasks"]>[number]) => task.updatedAt ?? task.createdAt ?? 0;
  const renameChat = (current: string) => {
    if (!bot || !threadId) return;
    Alert.prompt("Rename chat", undefined, [
      { text: t("Cancel"), style: "cancel" },
      { text: t("Save"), onPress: (title?: string) => { if (title?.trim()) patchChat(bot, threadId, { title: title.trim() }).catch(failed); } },
    ], "plain-text", current);
  };
  const leaveChat = async (hidden: string) => {
    if (!bot) return;
    const next = openChats(bot).filter((task) => task.threadId !== hidden).sort((a, b) => recent(b) - recent(a))[0];
    if (next) await switchChat(bot, next.threadId);
    else await newChat(bot);
  };
  const hideChat = () => {
    if (!bot || !threadId) return;
    const hidden = threadId;
    void (async () => {
      await leaveChat(hidden);
      await patchChat(bot, hidden, { archivedAt: Date.now() });
    })().catch(failed);
  };
  const removeChat = () => {
    if (!bot || !threadId) return;
    const gone = threadId;
    Alert.alert("Delete this chat?", t("Its messages are deleted on the computer too."), [
      { text: t("Cancel"), style: "cancel" },
      { text: t("Delete"), style: "destructive", onPress: () => void (async () => {
        const updated = await deleteChat(bot, gone);
        if (updated && openChats(updated).length === 0) await newChat(updated);
      })().catch(failed) },
    ]);
  };
  const pickChat = () => {
    if (!bot) return;
    const current = bot.tasks?.find((task) => task.threadId === bot.threadId);
    const others = openChats(bot).filter((task) => fresh || task.threadId !== bot.threadId).sort((a, b) => recent(b) - recent(a));
    const here = fresh || !current ? [] : [
      ...(current.sharedChat ? [] : [{ title: t("Rename chat"), run: () => renameChat(current.title) }]),
      { title: t("Hide chat"), run: hideChat },
      { title: t("Delete chat"), run: removeChat },
    ];
    const extra = [
      { title: t("New chat"), run: startChat },
      ...(fresh ? [] : [{ title: t("Search this chat"), run: () => router.push({ pathname: "/search", params: { threadId: bot.threadId } }) }]),
      ...(bot.browser !== false ? [{ title: t("Watch browser"), run: () => router.push({ pathname: "/browser/[botId]", params: { botId: bot.id } }) }] : []),
      ...here,
      { title: t("Bot settings"), run: () => router.push({ pathname: "/bot/[botId]", params: { botId: bot.id } }) },
    ];
    const options = [...others.map((task) => task.title || t("Untitled chat")), ...extra.map((item) => item.title), t("Cancel")];
    const about = fresh ? t("New chat") : [current?.title, contextUse(current)].filter(Boolean).join("\n") || undefined;
    ActionSheetIOS.showActionSheetWithOptions(
      { title: t("Conversations"), message: about, options, cancelButtonIndex: options.length - 1, destructiveButtonIndex: options.indexOf("Delete chat") },
      (index) => {
        if (index < others.length) {
          setFresh(false);
          if (others[index]!.threadId !== bot.threadId) switchChat(bot, others[index]!.threadId).catch(failed);
        } else extra[index - others.length]?.run();
      },
    );
  };
  const pinnedText = pinned?.message?.text ?? "A message from earlier in this chat";
  const unpin = () => {
    if (!bot || !threadId || !pinned) return;
    Alert.alert("Pinned message", pinnedText.slice(0, 400), [
      { text: t("Close"), style: "cancel" },
      { text: t("Unpin"), style: "destructive", onPress: () => void patchChat(bot, threadId, { pinnedMessageId: null }).catch(failed) },
    ]);
  };
  const stopTurn = async () => {
    if (!bot) return;
    try {
      await stop(bot, bot.threadId);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.background }} behavior="padding" keyboardVerticalOffset={headerHeight}>
      <Stack.Screen
        options={{
          // An opaque header: the chat scrolls below it, never under its buttons.
          headerTransparent: false,
          headerStyle: { backgroundColor: theme.background },
          headerShadowVisible: false,
          headerRight: () =>
            bot && open ? (
              <Pressable accessibilityRole="button" accessibilityLabel={t("New chat")} hitSlop={8} onPress={startChat} style={styles.headerIcon}>
                <SymbolView name="square.and.pencil" size={19} tintColor={theme.text} />
              </Pressable>
            ) : null,
          headerTitle: () =>
            bot ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`${bot.name}, conversations`} onPress={pickChat} disabled={!open} style={[styles.titlePill, { backgroundColor: theme.surface }]}>
                <BotAvatar bot={bot} size={24} working={working} />
                <Text style={[styles.titleName, { color: theme.text }]} numberOfLines={1}>{bot.name}</Text>
                {status_ && status_.tone !== "idle" ? (
                  <View style={[styles.titleDot, { backgroundColor: status_.tone === "needs" ? theme.needs : theme.working }]} />
                ) : null}
                <SymbolView name="chevron.down" size={10} weight="semibold" tintColor={theme.faint} />
              </Pressable>
            ) : null,
        }}
      />
      <ConnectionBanner status={status} onRetry={retry} />
      {loadError ? <Text style={[type.footnote, styles.error, { color: theme.danger }]}>{loadError}</Text> : null}
      {pinned ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t("Pinned: {text}", { text: pinnedText })} onPress={unpin} style={[styles.pinned, { borderBottomColor: theme.border }]}>
          <SymbolView name="pin.fill" size={13} tintColor={theme.muted} />
          <Text style={[type.footnote, { color: theme.text, flex: 1 }]} numberOfLines={2}>{pinnedText}</Text>
        </Pressable>
      ) : null}
      <View style={{ flex: 1 }}>
      {!bot ? (
        <Text style={[type.body, styles.center, { color: theme.muted }]}>{t("This bot is not on the computer any more.")}</Text>
      ) : !messages ? (
        <View style={styles.center}>{open ? <ActivityIndicator /> : null}</View>
      ) : (
        <FlatList
          ref={list}
          inverted
          keyboardShouldPersistTaps="handled"
          data={rows}
          onScroll={(event) => setScrolledUp(event.nativeEvent.contentOffset.y > 400)}
          scrollEventThrottle={100}
          keyExtractor={(row: ChatRow) => row.key}
          contentContainerStyle={{ paddingTop: 10 + barHeight, paddingBottom: 10, flexGrow: 1 }}
          scrollIndicatorInsets={{ top: barHeight }}
          onEndReached={() => void olderPage()}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={working ? <WorkingRow bot={bot} step={threadId ? currentStep(model, threadId) : null} /> : undefined}
          ListFooterComponent={loadingOlder ? <ActivityIndicator style={{ margin: 12 }} /> : undefined}
          ListEmptyComponent={
            <View style={styles.hello}>
              <BotAvatar bot={bot} size={88} />
              <Text style={[styles.helloName, { color: theme.text }]}>{bot.name}</Text>
              {bot.title || bot.description ? <Text style={[styles.helloText, { color: theme.muted }]} numberOfLines={3}>{bot.title || bot.description}</Text> : null}
              <Text style={[styles.helloText, { color: theme.faint }]}>{t("Say hello to start this chat.")}</Text>
            </View>
          }
          renderItem={({ item: row }) => row.kind === "time" ? <TimeLine at={row.at} day={row.day} /> : row.kind === "unread" ? <UnreadLine /> : row.kind === "outgoing" ? (
            <OutgoingBubble outgoing={row.outgoing} onRetry={() => void retrySend(row.outgoing.sendId)} onDiscard={() => discardSend(row.outgoing.sendId)} />
          ) : ((item) => (
            <MessageBubble
              message={item}
              threadId={threadId ?? undefined}
              actions={actionsFor(item)}
              onAnswer={item.card && threadId ? (choice) => answer(bot.id, threadId, item.id, item.card!, choice) : undefined}
              onPress={item.widget && threadId && open ? (ref, values, other) => press(bot, threadId, item, ref, values, other) : undefined}
            />
          ))(row.message)}
        />
      )}
      {scrolledUp ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Scroll to the newest message")}
          onPress={() => list.current?.scrollToOffset({ offset: 0, animated: true })}
          style={[styles.toBottom, { bottom: barHeight + 8, backgroundColor: theme.surfaceRaised, borderColor: theme.border }]}
        >
          <SymbolView name="arrow.down" size={16} weight="semibold" tintColor={theme.text} />
        </Pressable>
      ) : null}
      <View style={[styles.composer, { paddingBottom: keyboardUp ? 8 : Math.max(insets.bottom, 8) }]} onLayout={(event) => setBarHeight(event.nativeEvent.layout.height)}>
        {bot && engines ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("Model: {name}", { name: modelLabel(engines, threadModel(bot, fresh ? undefined : threadId)) })}
            accessibilityHint={fresh ? t("Send the first message, then choose this chat's model") : t("Choose this chat's model")}
            disabled={!open || fresh || !threadId}
            onPress={() => router.push({ pathname: "/model", params: { botId: bot.id, threadId: threadId! } })}
            style={styles.modelChip}
            hitSlop={6}
          >
            <SymbolView name="cpu" size={12} tintColor={theme.faint} />
            <Text style={[type.footnote, { color: theme.muted, flexShrink: 1 }]} numberOfLines={1}>{modelLabel(engines, threadModel(bot, fresh ? undefined : threadId))}</Text>
            {open && !fresh ? <SymbolView name="chevron.down" size={9} weight="semibold" tintColor={theme.faint} /> : null}
          </Pressable>
        ) : null}
        {bot && threadId ? queuedHere.map((item, index) => (
          <View key={item.queueId} style={[styles.queued, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <SymbolView name="clock" size={13} tintColor={theme.muted} />
            <View style={{ flex: 1 }}>
              <Text style={[type.footnote, { color: theme.text }]} numberOfLines={2}>{item.text}</Text>
              <Text style={[type.caption, { color: theme.faint }]} numberOfLines={1}>{item.why ?? t("Sends when this reply ends")}</Text>
            </View>
            {working && index === 0 ? (
              <Pressable accessibilityRole="button" accessibilityLabel={queuedHere.length > 1 ? t("Send all now") : t("Send now")} hitSlop={8} disabled={!open} onPress={() => void sendQueuedNow(bot, threadId, item.queueId).catch(failed)}>
                <SymbolView name="arrow.up.circle.fill" size={22} tintColor={theme.accent} />
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityLabel={t("Remove from queue")} hitSlop={8} disabled={!open} onPress={() => void removeQueued(bot, threadId, item.queueId).catch(failed)}>
              <SymbolView name="xmark.circle.fill" size={22} tintColor={theme.faint} />
            </Pressable>
          </View>
        )) : null}
        {editing && editingHere ? (
          <View style={styles.editing}>
            <SymbolView name="pencil" size={13} tintColor={theme.muted} />
            <Text style={[type.footnote, { color: theme.muted, flex: 1 }]}>{t("Editing message")}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t("Cancel editing")} hitSlop={8} onPress={() => { setDraft(editing.draft); setEditing(null); }}>
              <SymbolView name="xmark.circle.fill" size={18} tintColor={theme.faint} />
            </Pressable>
          </View>
        ) : null}
        {attached.length && !editingHere ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tray} keyboardShouldPersistTaps="handled">
            {attached.map((item) => (
              <View key={item.id} accessibilityLabel={`${item.name}${item.error ? `, not attached: ${item.error}` : item.path ? "" : ", uploading"}`} style={[styles.chip, { backgroundColor: theme.surface, borderColor: item.error ? theme.danger : theme.border }]}>
                {item.kind === "image" && item.uri ? <Image source={{ uri: item.uri }} style={styles.thumb} /> : (
                  <View style={[styles.thumb, styles.fileThumb]}><SymbolView name="doc" size={20} tintColor={theme.muted} /></View>
                )}
                {item.kind === "file" ? <Text numberOfLines={2} style={[type.caption, styles.chipName, { color: theme.text }]}>{item.name}</Text> : null}
                {!item.path && !item.error ? <ActivityIndicator style={StyleSheet.absoluteFill} /> : null}
                {item.error ? <SymbolView name="exclamationmark.circle.fill" size={18} tintColor={theme.danger} style={styles.chipBadge} /> : null}
                <Pressable accessibilityRole="button" accessibilityLabel={t("Remove {name}", { name: item.name })} hitSlop={8} onPress={() => setAttached((items) => items.filter((entry) => entry.id !== item.id))} style={styles.chipRemove}>
                  <SymbolView name="xmark.circle.fill" size={20} tintColor={theme.text} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}
        <GlassPill style={styles.field}>
          {editingHere ? null : <MenuView
            colorScheme={theme.dark ? "dark" : "light"}
            actions={[
              { id: "camera", title: t("Camera"), image: "camera" },
              { id: "photos", title: t("Photos"), image: "photo.on.rectangle" },
              { id: "files", title: t("Files"), image: "folder" },
            ]}
            onPressAction={(event) => void pick(event.nativeEvent.event)}
          >
            <View accessibilityRole="button" accessibilityLabel={t("Attach")} style={[styles.plus, { opacity: open && bot ? 1 : 0.35 }]}>
              <SymbolView name="plus" size={18} weight="semibold" tintColor={theme.text} />
            </View>
          </MenuView>}
          <TextInput
            value={draft}
            onChangeText={(text) => setDraft(text, !editingHere)}
            placeholder={bot ? t("Message {name}", { name: bot.name }) : t("Message")}
            placeholderTextColor={theme.muted}
            multiline
            editable={!!bot}
            accessibilityLabel={t("Message")}
            style={[type.body, styles.input, { color: theme.text }]}
          />
          {working ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("Stop")} accessibilityState={{ disabled: !open }} disabled={!open} onPress={() => void stopTurn()} style={[styles.send, { backgroundColor: theme.text, opacity: open ? 1 : 0.35 }]}>
              <SymbolView name="stop.fill" size={14} tintColor={theme.background} />
            </Pressable>
          ) : null}
          {!working || draft.trim() || (!editingHere && ready.length > 0) ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t("Send")} disabled={!canSend} onPress={() => void submit()} style={[styles.send, { backgroundColor: canSend ? theme.accent : theme.surfaceRaised }]}>
              {sending ? <ActivityIndicator color={theme.accentText} /> : <SymbolView name="arrow.up" size={16} weight="bold" tintColor={canSend ? theme.accentText : theme.muted} />}
            </Pressable>
          ) : null}
        </GlassPill>
      </View>
      </View>
      <Modal visible={selecting !== null && !covered} presentationStyle="pageSheet" animationType="slide" onRequestClose={() => setSelecting(null)}>
        <View style={[styles.sheet, { backgroundColor: theme.background }]}>
          <View style={styles.sheetBar}>
            <Text style={[type.headline, { color: theme.text }]}>{t("Select Text")}</Text>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setSelecting(null)}>
              <Text style={[type.headline, { color: theme.unread }]}>{t("Done")}</Text>
            </Pressable>
          </View>
          <TextInput value={selecting ?? ""} editable={false} multiline scrollEnabled style={[type.body, styles.selectable, { color: theme.text }]} />
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  titlePill: { flexDirection: "row", alignItems: "center", gap: 7, paddingLeft: 6, paddingRight: 12, height: 36, borderRadius: 18, maxWidth: 240 },
  titleName: { fontSize: 16, fontWeight: "600", flexShrink: 1 },
  titleDot: { width: 7, height: 7, borderRadius: 4 },
  hello: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: 32, paddingVertical: 48 },
  helloName: { fontSize: 22, lineHeight: 26, fontWeight: "600", marginTop: 8 },
  helloText: { fontSize: 15, lineHeight: 19, textAlign: "center" },
  headerIcon: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
  toBottom: { position: "absolute", alignSelf: "center", width: 40, height: 40, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center", zIndex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center" },
  empty: { textAlign: "center", padding: 32, transform: [{ scaleY: -1 }] },
  error: { paddingHorizontal: 16, paddingVertical: 6 },
  composer: { position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 10, paddingTop: 6 },
  field: { flexDirection: "row", alignItems: "flex-end", gap: 6, borderRadius: 22, paddingLeft: 5, paddingRight: 5, paddingVertical: 5 },
  plus: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  tray: { gap: 8, paddingHorizontal: 4, paddingBottom: 8, paddingTop: 10 },
  chip: { flexDirection: "row", alignItems: "center", borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 4, gap: 6, maxWidth: 200 },
  thumb: { width: 52, height: 52, borderRadius: 10 },
  fileThumb: { alignItems: "center", justifyContent: "center" },
  chipName: { flexShrink: 1, paddingRight: 18 },
  chipBadge: { position: "absolute", left: 20, top: 20 },
  chipRemove: { position: "absolute", top: -8, right: -8 },
  modelChip: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", paddingHorizontal: 8, paddingBottom: 6, maxWidth: "90%" },
  input: { flex: 1, minHeight: 34, maxHeight: 140, paddingTop: 6, paddingBottom: 6 },
  editing: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingBottom: 6 },
  sheet: { flex: 1 },
  pinned: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  queued: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6, marginHorizontal: 4, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  sheetBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 18, paddingVertical: 14 },
  selectable: { flex: 1, paddingHorizontal: 18, paddingBottom: 32 },
  send: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
});
