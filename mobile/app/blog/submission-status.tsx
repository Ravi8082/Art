import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { useLocalSearchParams } from 'expo-router';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HaatText as Text, MessageState, PageHeading, styles } from '@/components/haat-ui';
import { theme } from '@/constants/theme';
import { api, getApiErrorMessage } from '@/lib/api';
import { useRefreshOnFocus } from '@/lib/query-refresh';
import { useSessionStore } from '@/store/session';

type SubmissionStatus = {
  id: string;
  title: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewNote: string | null;
  submittedAt: string;
  reviewedAt: string | null;
};

export default function BlogSubmissionStatusScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useSessionStore((state) => state.user);
  useRefreshOnFocus('blog');
  const submission = useQuery({
    queryKey: ['blog', 'submission-status', user?.id, id],
    queryFn: async () => (await api.get<SubmissionStatus>(`/content/blog/submissions/${encodeURIComponent(id ?? '')}/status`)).data,
    enabled: Boolean(id && user),
  });
  const notFound = axios.isAxiosError(submission.error) && submission.error.response?.status === 404;

  return (
    <SafeAreaView style={styles.page} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <PageHeading eyebrow="The Haat Journal" title="Submission status" description="Your review details are visible only to the account that submitted this story." />
        {!id ? (
          <MessageState title="Submission not found" description="This notification does not include a valid submission reference." />
        ) : !user ? (
          <MessageState title="Sign in to view this update" description="Use the account associated with your blog submission." />
        ) : submission.isPending ? (
          <MessageState title="Loading review status" description="Checking your submission with the website team." loading />
        ) : submission.isError ? (
          <MessageState
            title={notFound ? 'Submission not found' : 'Review status could not load'}
            description={notFound
              ? 'This submission may have been deleted, or it belongs to a different account.'
              : getApiErrorMessage(submission.error)}
          />
        ) : (
          <SafeAreaView style={[styles.surface, { gap: 8 }]} edges={[]}>
            <Text style={{ color: theme.cream, fontFamily: 'HaatDisplay', fontSize: 20 }}>{submission.data.title}</Text>
            <Text style={{ color: theme.champagne, fontSize: 12, fontWeight: '700' }}>{submission.data.status.replaceAll('_', ' ')}</Text>
            {submission.data.reviewNote ? <Text style={{ color: theme.muted, fontSize: 13, lineHeight: 20 }}>{submission.data.reviewNote}</Text> : null}
          </SafeAreaView>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
