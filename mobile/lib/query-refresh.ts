import { useCallback } from 'react';
import { useFocusEffect } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';

export function useRefreshOnFocus(prefix: string) {
  const queryClient = useQueryClient();
  useFocusEffect(useCallback(() => {
    void queryClient.refetchQueries({ queryKey: [prefix], type: 'active', stale: true });
  }, [prefix, queryClient]));
}
