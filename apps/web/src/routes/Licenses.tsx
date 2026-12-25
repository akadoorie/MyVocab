import { useQuery } from '@tanstack/react-query';
import { BackLink, useBackFrom } from '../components/BackLink';
import { useRetryOnReturn } from '../lib/retry-on-return';
import { strings } from '../strings';

/** The licences file the build writes (D-099); one file, in English, as the authors ship them. */
export const LICENSES_FILE = '/third-party-licenses.txt';

/**
 * The third-party licences as an app page (D-160), not the raw file: an installed app has no
 * browser toolbar, so a plain text file left it with no way back.
 */
export function Licenses() {
  const l = strings.licenses;
  const back = useBackFrom();
  const text = useQuery({
    queryKey: ['licenses'],
    queryFn: async () => {
      const res = await fetch(LICENSES_FILE);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    },
    staleTime: Infinity,
  });
  useRetryOnReturn(text.isError, () => void text.refetch());
  return (
    <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 pb-12">
      {back && <BackLink text={strings.nav.backTo(back.label)} className="text-sm" />}
      <h1 className="pt-2 pb-4 text-3xl font-semibold tracking-tight">{strings.nav.licenses}</h1>
      {text.isPending ? (
        <p className="text-muted">{l.loading}</p>
      ) : text.isError ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-muted">{l.loadFailed}</p>
          <button
            type="button"
            className="cursor-pointer text-accent"
            onClick={() => void text.refetch()}
          >
            {l.retry}
          </button>
        </div>
      ) : (
        // The texts are legal texts in English: left to right on the Hebrew screens too.
        <pre
          lang="en"
          dir="ltr"
          className="overflow-x-auto rounded-[14px] border border-border bg-surface p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted"
        >
          {text.data}
        </pre>
      )}
    </main>
  );
}
