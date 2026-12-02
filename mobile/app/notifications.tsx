import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import type { Href } from 'expo-router';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HaatButton, HaatText as Text, MessageState, PageHeading, formatDateRange, styles } from '@/components/haat-ui';
import { theme } from '@/constants/theme';
import { api, Exhibition, getApiErrorMessage, resolveMediaUrl } from '@/lib/api';
import { cancelEventReminder, getScheduledEventReminders, scheduleEventReminder } from '@/lib/event-reminders';
import { notificationRoute, registerPushDevice, unregisterPushDevice } from '@/lib/push-notifications';
import { useRefreshOnFocus } from '@/lib/query-refresh';
import { useSessionStore } from '@/store/session';

type InboxNotification = {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown> | string | null;
  readAt: string | null;
  createdAt: string;
};

export default function NotificationsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useSessionStore((state) => state.user);
  const [reminders, setReminders] = useState<Map<string, string>>(new Map());
  const [busyEventId, setBusyEventId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [pushBusy, setPushBusy] = useState(false);
  useRefreshOnFocus('notifications');

  const inbox = useInfiniteQuery({
    queryKey: ['notifications', 'inbox'],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => (await api.get<{
      notifications: InboxNotification[];
      unreadCount: number;
      nextCursor: string | null;
    }>('/notifications', { params: { limit: 20, cursor: pageParam ?? undefined } })).data,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: Boolean(user),
  });

  const events = useQuery({
    queryKey: ['notifications', 'events'],
    queryFn: async () => (await api.get<{ events: Exhibition[] }>('/events', {
      params: { page: 1, pageSize: 30, upcoming: 'true' },
    })).data.events,
  });

  async function loadReminders() {
    if (Platform.OS === 'web') return;
    try {
      const scheduled = await getScheduledEventReminders();
      setReminders(new Map(scheduled.map((reminder) => [reminder.eventId, reminder.id])));
      setError('');
    } catch (requestError) {
      setError(getApiErrorMessage(requestError));
    }
  }

  useEffect(() => {
    void loadReminders();
  }, []);

  async function toggleReminder(event: Exhibition) {
    setBusyEventId(event.id);
    setError('');
    setMessage('');
    let localReminderChanged = false;
    try {
      const reminderId = reminders.get(event.id);
      if (reminderId) {
        await cancelEventReminder(reminderId);
        localReminderChanged = true;
        setReminders((current) => {
          const next = new Map(current);
          next.delete(event.id);
          return next;
        });
        setMessage(`Reminder removed for ${event.title}.`);
      } else {
        const scheduled = await scheduleEventReminder(event);
        localReminderChanged = true;
        setReminders((current) => new Map(current).set(event.id, scheduled.id));
        let reminderMessage = scheduled.alreadyScheduled
          ? `A reminder is already scheduled for ${event.title}.`
          : `Local reminder set for ${scheduled.reminderDate.toLocaleString('en-IN')}.`;
        if (user) {
          await registerPushDevice(user.id, true);
          await api.post(`/notifications/events/${encodeURIComponent(event.id)}/reminders`);
          reminderMessage += ' Push reminders are enabled for 30 days and 24 hours before the exhibition.';
        } else {
          reminderMessage += ' Sign in to enable remote 30-day and 24-hour reminders.';
        }
        setMessage(reminderMessage);
      }
      if (reminderId && user) {
        await api.delete(`/notifications/events/${encodeURIComponent(event.id)}/reminders`);
      }
    } catch (requestError) {
      const detail = getApiErrorMessage(requestError);
      setError(localReminderChanged && user
        ? `The local reminder changed, but the remote reminder could not be updated: ${detail}`
        : detail);
    } finally {
      setBusyEventId('');
    }
  }

  async function enablePush() {
    if (!user) {
      router.push('/login');
      return;
    }
    setPushBusy(true);
    setError('');
    setMessage('');
    try {
      await registerPushDevice(user.id, true);
      setMessage('Push notifications are enabled on this device.');
    } catch (requestError) {
      setError(getApiErrorMessage(requestError));
    } finally {
      setPushBusy(false);
    }
  }

  async function disablePush() {
    setPushBusy(true);
    setError('');
    setMessage('');
    try {
      await unregisterPushDevice();
      setMessage('Push notifications were disabled for this device.');
    } catch (requestError) {
      setError(getApiErrorMessage(requestError));
    } finally {
      setPushBusy(false);
    }
  }

  async function openNotification(item: InboxNotification) {
    setError('');
    try {
      if (!item.readAt) await api.patch(`/notifications/${encodeURIComponent(item.id)}/read`);
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
      const data = typeof item.data === 'string' ? JSON.parse(item.data) as unknown : item.data;
      const path = notificationRoute({ ...(data && typeof data === 'object' ? data : {}), notificationType: item.type });
      if (path) router.push(path as Href);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError));
    }
  }

  async function markAllRead() {
    setError('');
    try {
      await api.post('/notifications/read-all');
      await queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } catch (requestError) {
      setError(getApiErrorMessage(requestError));
    }
  }

  async function refresh() {
    await Promise.all([events.refetch(), loadReminders()]);
  }

  return (
    <SafeAreaView style={styles.page} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={events.isRefetching} onRefresh={() => void refresh()} tintColor={theme.champagne} />}
        showsVerticalScrollIndicator={false}>
        <PageHeading eyebrow="Stay in the loop" title="Event reminders" description="Choose local reminders and remote updates for upcoming Haat of Art exhibitions." />
        {Platform.OS !== 'web' ? (
          <View style={[styles.surface, { gap: 8 }]}>
            <Text style={{ color: theme.cream, fontSize: 15, fontWeight: '700' }}>Push notifications</Text>
            <Text style={{ color: theme.muted, fontSize: 12 }}>
              Enable this device for booking updates, announcements, and 30-day and 24-hour exhibition reminders.
            </Text>
            <HaatButton
              label={pushBusy ? 'Updating…' : 'Enable push notifications'}
              disabled={pushBusy}
              onPress={() => void enablePush()}
            />
            {user ? (
              <Pressable
                accessibilityRole="button"
                disabled={pushBusy}
                onPress={() => void disablePush()}
                style={{ alignSelf: 'flex-start', paddingVertical: 5 }}>
                <Text style={{ color: theme.terracotta, fontSize: 12 }}>Disable push on this device</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {user ? (
          <View style={{ gap: 9 }}>
            <View style={{ alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ color: theme.cream, fontSize: 17, fontWeight: '700' }}>Notification inbox</Text>
              {(inbox.data?.pages[0]?.unreadCount ?? 0) > 0 ? (
                <Pressable accessibilityRole="button" onPress={() => void markAllRead()}>
                  <Text style={{ color: theme.terracotta, fontSize: 12 }}>Mark all read</Text>
                </Pressable>
              ) : null}
            </View>
            {inbox.isPending ? (
              <MessageState title="Loading notifications" description="Getting your latest updates." loading />
            ) : inbox.isError ? (
              <MessageState title="Notifications could not load" description={getApiErrorMessage(inbox.error)} action={<HaatButton label="Retry" onPress={() => void inbox.refetch()} />} />
            ) : inbox.data?.pages.every((page) => page.notifications.length === 0) ? (
              <MessageState title="No notifications yet" description="Important updates will appear here." />
            ) : (
              <>
                {inbox.data?.pages.flatMap((page) => page.notifications).map((item) => (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    onPress={() => void openNotification(item)}
                    style={[styles.surface, { borderColor: item.readAt ? theme.border : theme.terracotta, borderWidth: 1, gap: 5, padding: 13 }]}>
                    <Text style={{ color: theme.cream, fontSize: 14, fontWeight: item.readAt ? '500' : '700' }}>{item.title}</Text>
                    <Text style={{ color: theme.muted, fontSize: 12 }}>{item.body}</Text>
                    <Text style={{ color: theme.terracotta, fontSize: 10 }}>
                      {new Date(`${item.createdAt.replace(' ', 'T')}+05:30`).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </Text>
                  </Pressable>
                ))}
                {inbox.hasNextPage ? (
                  <HaatButton label={inbox.isFetchingNextPage ? 'Loading…' : 'Load more'} disabled={inbox.isFetchingNextPage} onPress={() => void inbox.fetchNextPage()} variant="secondary" />
                ) : null}
              </>
            )}
          </View>
        ) : (
          <MessageState title="Sign in for your notification inbox" description="Push notifications and account updates are linked to your Haat of Art account." action={<HaatButton label="Sign in" onPress={() => router.push('/login')} />} />
        )}
        {Platform.OS === 'web' ? (
          <MessageState title="Reminders need the mobile app" description="Open The Haat of Art on Android or iOS to schedule event notifications." />
        ) : null}
        {events.isPending ? (
          <MessageState title="Loading upcoming events" description="Getting current exhibitions from The Haat of Art." loading />
        ) : events.isError ? (
          <MessageState title="Upcoming events could not load" description={getApiErrorMessage(events.error)} action={<HaatButton label="Retry" onPress={() => void events.refetch()} />} />
        ) : events.data?.length ? (
          <View style={{ gap: 11 }}>
            {events.data.map((event) => {
              const imageUrl = resolveMediaUrl(event.media.find((item) => item.mediaType === 'IMAGE')?.url);
              const reminderSet = reminders.has(event.id);
              return (
                <View key={event.id} style={[styles.surface, { flexDirection: 'row', gap: 11, padding: 11 }]}>
                  {imageUrl ? (
                    <Image source={{ uri: imageUrl }} contentFit="cover" transition={250} accessibilityLabel={event.title} style={{ backgroundColor: theme.surfaceRaised, borderRadius: 11, height: 94, width: 92 }} />
                  ) : null}
                  <View style={{ flex: 1, gap: 5, justifyContent: 'center' }}>
                    <Text numberOfLines={2} style={{ color: theme.cream, fontFamily: 'HaatDisplay', fontSize: 17, fontWeight: '600' }}>{event.title}</Text>
                    <Text numberOfLines={1} style={{ color: theme.muted, fontSize: 10 }}>{formatDateRange(event.startsAt, event.endsAt)} · {event.city}</Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ disabled: Platform.OS === 'web' || busyEventId === event.id, selected: reminderSet }}
                      disabled={Platform.OS === 'web' || busyEventId === event.id}
                      onPress={() => void toggleReminder(event)}
                      style={{ alignSelf: 'flex-start', backgroundColor: reminderSet ? theme.surfaceRaised : theme.terracotta, borderRadius: 15, marginTop: 2, paddingHorizontal: 12, paddingVertical: 8 }}>
                      <Text style={{ color: reminderSet ? theme.terracotta : '#FFFFFF', fontSize: 12, fontWeight: '600' }}>
                        {busyEventId === event.id ? 'Updating…' : reminderSet ? 'Reminder set · Remove' : 'Remind me'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        ) : (
          <MessageState title="No upcoming exhibitions" description="Event reminders will be available when new exhibitions are published." />
        )}
        {message ? <Text style={{ color: theme.terracotta, fontSize: 13 }}>{message}</Text> : null}
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );
}
