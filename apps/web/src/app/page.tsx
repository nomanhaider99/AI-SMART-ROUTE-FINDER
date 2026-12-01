import { ALGORITHMS, type Algorithm } from '@trf/shared';
import Link from 'next/link';
import { SearchDemo } from '@/components/landing/search-demo';
import { Button } from '@/components/ui/button';
import { ALGORITHM_NAMES } from '@/lib/format';

const BEHAVIOUR: Record<Algorithm, { next: string; optimal: string }> = {
  bfs: { next: 'The node discovered longest ago', optimal: 'Only for fewest road segments' },
  dfs: { next: 'The node discovered most recently', optimal: 'No' },
  ucs: { next: 'The cheapest to reach so far', optimal: 'Yes' },
  greedy: { next: 'The one that looks closest to the goal', optimal: 'No' },
  astar: { next: 'The lowest cost so far plus estimate to go', optimal: 'Yes' },
};

export default function HomePage() {
  return (
    <>
      <section className="mx-auto w-full max-w-6xl px-4 pt-10 pb-8 md:pt-16">
        <h1 className="max-w-3xl text-4xl leading-[1.05] md:text-6xl">
          Watch a search find its way across Karachi
        </h1>
        <p className="mt-4 max-w-2xl text-lg">
          Pick two points on a real road map. Five AI search algorithms look for the route, through
          simulated rush-hour traffic and closed roads, and you can replay every step they take.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild className="h-12 px-6 text-lg font-bold">
            <Link href="/map">Open the map</Link>
          </Button>
          <Button asChild variant="outline" className="h-12 px-6 text-lg font-bold">
            <Link href="/problem">Read the problem formulation</Link>
          </Button>
        </div>
        <div className="mt-10">
          <SearchDemo />
        </div>
      </section>

      <section className="border-y bg-card">
        <div className="mx-auto w-full max-w-6xl px-4 py-10">
          <h2 className="text-3xl">Five ways to choose the next road</h2>
          <p className="mt-2 max-w-prose">
            All five explore the same map. The only difference is which waiting intersection each
            one looks at next.
          </p>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left">
              <thead>
                <tr className="border-b-2 border-foreground">
                  <th scope="col" className="py-2 pr-4">
                    Algorithm
                  </th>
                  <th scope="col" className="py-2 pr-4">
                    Looks next at
                  </th>
                  <th scope="col" className="py-2">
                    Finds the best route?
                  </th>
                </tr>
              </thead>
              <tbody>
                {ALGORITHMS.map((algorithm) => (
                  <tr key={algorithm} className="border-b">
                    <th scope="row" className="py-2.5 pr-4 text-lg font-extrabold">
                      {ALGORITHM_NAMES[algorithm]}
                    </th>
                    <td className="py-2.5 pr-4">{BEHAVIOUR[algorithm].next}</td>
                    <td className="py-2.5">{BEHAVIOUR[algorithm].optimal}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-10 md:grid-cols-[1fr_1.4fr]">
        <h2 className="text-3xl">Traffic that changes the answer</h2>
        <div className="max-w-prose space-y-3">
          <p>
            Congestion follows the time of day in Karachi, so the fastest route at 3 in the morning
            can be the wrong one at half past eight. Choose a departure time and compare.
          </p>
          <p>
            With a free account you can report a closed road and watch routes change, save the trips
            you care about and look back at past searches. Traffic here is simulated, not a live
            feed.
          </p>
          <Button asChild variant="outline" size="lg">
            <Link href="/register">Create an account</Link>
          </Button>
        </div>
      </section>
    </>
  );
}
