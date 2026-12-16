/**
 * A term's meanings after the meanings around it are rearranged (the Resolve page, D-288): the ones
 * it keeps stay in place; one it leaves in the group gives its place to the next it joins there (so
 * a moved term keeps its order); any others go last. `stored`: its meanings in its order now;
 * `group`: the meanings rearranged; `joined`: those of the group it is on after, in order; `keeps`:
 * whether it stays on one of its own.
 */
export function finalMeaningOrder(
  stored: readonly string[],
  group: ReadonlySet<string>,
  joined: readonly string[],
  keeps: (meaningId: string) => boolean,
): string[] {
  const queue = joined.filter((m) => !stored.includes(m));
  const out: string[] = [];
  for (const m of stored) {
    if (!group.has(m) || keeps(m)) out.push(m);
    else if (queue.length > 0) out.push(queue.shift()!);
  }
  return [...out, ...queue];
}
