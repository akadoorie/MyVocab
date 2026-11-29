import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { markSignedOut } from '../../lib/session';
import { useProgress } from '../practice/ProgressProvider';

/** Signs out after sending any unsent practice progress (it would otherwise wait for the next sign-in). */
export function useSignOut(): () => Promise<void> {
  const progress = useProgress();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useCallback(async () => {
    await progress?.send();
    try {
      await api.signOut();
    } finally {
      markSignedOut(queryClient);
      queryClient.removeQueries({ queryKey: ['known'] });
      queryClient.removeQueries({ queryKey: ['saved'] });
      queryClient.removeQueries({ queryKey: ['counts'] });
      navigate('/');
    }
  }, [progress, queryClient, navigate]);
}
