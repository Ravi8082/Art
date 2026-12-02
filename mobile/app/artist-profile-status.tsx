import { useQuery } from '@tanstack/react-query';
import { Link } from 'expo-router';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HaatText as Text, MessageState, PageHeading, styles } from '@/components/haat-ui';
import { theme } from '@/constants/theme';
import { api, getApiErrorMessage } from '@/lib/api';
import { useRefreshOnFocus } from '@/lib/query-refresh';
import { useSessionStore } from '@/store/session';

type ArtistProfile = {
  profile: {
    displayName: string;
    status: string;
    reviewNote: string | null;
  } | null;
};

export default function ArtistProfileStatusScreen() {
  const user = useSessionStore((state) => state.user);
  useRefreshOnFocus('artist-profile');
  const profile = useQuery({
    queryKey: ['artist-profile', 'me', user?.id],
    queryFn: async () => (await api.get<ArtistProfile>('/artist-profile/me')).data,
    enabled: Boolean(user),
  });

  return (
    <SafeAreaView style={styles.page} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <PageHeading eyebrow="Artist profile" title="Review status" description="See the latest outcome from the Haat of Art team." />
        {!user ? (
          <MessageState title="Sign in to view your profile" description="Artist profile review updates are private to your account." />
        ) : profile.isPending ? (
          <MessageState title="Loading profile status" description="Checking the latest review outcome." loading />
        ) : profile.isError ? (
          <MessageState title="Profile status could not load" description={getApiErrorMessage(profile.error)} />
        ) : profile.data.profile ? (
          <View style={[styles.surface, { gap: 8 }]}>
            <Text style={{ color: theme.cream, fontSize: 16, fontWeight: '700' }}>{profile.data.profile.displayName}</Text>
            <Text style={{ color: theme.champagne, fontSize: 12, fontWeight: '700' }}>{profile.data.profile.status.replaceAll('_', ' ')}</Text>
            {profile.data.profile.reviewNote ? <Text style={{ color: theme.muted, fontSize: 13, lineHeight: 20 }}>{profile.data.profile.reviewNote}</Text> : null}
          </View>
        ) : (
          <MessageState title="No artist profile found" description="Start your artist profile from the application tab." />
        )}
        <Link href="/(tabs)/post" asChild>
          <Pressable accessibilityRole="link" style={[styles.surface, { alignItems: 'center', minHeight: 46, justifyContent: 'center' }]}>
            <Text style={{ color: theme.terracotta, fontSize: 12, fontWeight: '700' }}>Open artist profile</Text>
          </Pressable>
        </Link>
      </ScrollView>
    </SafeAreaView>
  );
}
