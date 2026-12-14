import type { QuickTermList } from '@myvocab/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId } from 'react';
import { Link } from 'react-router';
import { useToast } from '../../components/Toast';
import { adminStrings as s } from '../../strings-admin';
import { adminApi } from './admin-api';
import { QUICK_TERMS_QUERY, QuickTermForm } from './QuickTermForm';

/**
 * The quick-term panel on the Home page (D-274), opened by the admins' "+" key. Its own lazy chunk:
 * learners never download it. ➤ (or Enter) adds the term and closes it, and a message on Home says
 * it was saved. ✕, Escape or a tap outside closes it without adding. English and left to right, as the rest of the admin area.
 */
export function QuickTermSheet({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const queryClient = useQueryClient();
  const toast = useToast();
  // Loaded as the panel opens, so the message after an add can say how many wait.
  useQuery({ queryKey: QUICK_TERMS_QUERY, queryFn: adminApi.quickTerms });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4">
      {/* A tap outside the panel closes it (the keyboard has Escape and the ✕). */}
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/60"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        lang="en"
        dir="ltr"
        className="relative flex w-full max-w-md flex-col gap-4 rounded-t-[16px] border border-border bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-[var(--card-shadow)] md:rounded-[16px]"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-lg font-semibold">
            {s.quickTerms.title}
          </h2>
          <button
            type="button"
            aria-label={s.quickTerms.close}
            onClick={onClose}
            className="-me-2 flex min-h-10 min-w-10 items-center justify-center rounded-full text-muted hover:text-text"
          >
            ✕
          </button>
        </div>
        <QuickTermForm
          focusFirst
          onAdded={(added) => {
            // The form has put it in the list already, when the list was loaded.
            const waiting =
              queryClient.getQueryData<QuickTermList>(QUICK_TERMS_QUERY)?.quickTerms.length;
            toast.show({ message: s.quickTerms.saved(added.text, waiting) });
            onClose();
          }}
        />
        <p className="flex justify-end text-sm">
          <Link to="/admin/quick-terms" className="text-accent">
            {s.quickTerms.seeAll} →
          </Link>
        </p>
      </div>
    </div>
  );
}
