/**
 * Which of `count` registries (a pool's workers) takes each call: the one with the fewest
 * calls under way, but a generator in a group of `affinity` (generator key to group) always
 * the one its group went to first. Call `start` as a call begins and the release it returns
 * once it ends.
 */
export function createGeneratorRouter(
  count: number,
  affinity: Readonly<Record<string, string>>,
) {
  const busy = new Array<number>(count).fill(0);
  const pinned = new Map<string, number>();
  const leastBusy = () => {
    let at = 0;
    for (let i = 1; i < count; i++) if (busy[i] < busy[at]) at = i;
    return at;
  };
  return {
    start(key: string): [at: number, done: () => void] {
      let at = 0;
      if (count > 1) {
        const group = affinity[key];
        if (group === undefined) at = leastBusy();
        else {
          const known = pinned.get(group);
          at = known ?? leastBusy();
          if (known === undefined) pinned.set(group, at);
        }
      }
      busy[at]++;
      let ended = false;
      return [
        at,
        () => {
          if (ended) return;
          ended = true;
          busy[at]--;
        },
      ];
    },
  };
}
