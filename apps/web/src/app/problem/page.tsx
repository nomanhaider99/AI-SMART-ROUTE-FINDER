import { CONSISTENCY_CONDITIONS, ENVIRONMENT_PROPERTIES, PEAS } from '@trf/shared';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ProblemPage } from '@/components/problem/problem-page';

export const metadata: Metadata = { title: 'Problem formulation' };

export default function Page() {
  return (
    <article className="mx-auto w-full max-w-5xl px-4 py-8">
      <h1 className="text-3xl md:text-4xl">Route finding as a search problem</h1>
      <Suspense>
        <ProblemPage />
      </Suspense>

      <section className="mt-10">
        <h2 className="text-2xl">When is the heuristic consistent?</h2>
        <p className="mt-2 max-w-prose">
          A* keeps a closed set and never reopens a node, so the heuristic must be consistent, not
          only admissible. These three conditions guarantee it, and the project tests each one.
        </p>
        <ul className="mt-3 max-w-prose list-disc space-y-1 pl-5">
          {CONSISTENCY_CONDITIONS.map((condition) => (
            <li key={condition}>{condition}</li>
          ))}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="text-2xl">Task environment (PEAS)</h2>
        <dl className="mt-3 max-w-prose space-y-3">
          {PEAS.map(({ part, definition }) => (
            <div key={part}>
              <dt className="font-extrabold">{part}</dt>
              <dd>{definition}</dd>
            </div>
          ))}
        </dl>
        <h3 className="mt-6 text-lg">Properties of the environment</h3>
        <p className="mt-1 max-w-prose">{ENVIRONMENT_PROPERTIES}</p>
      </section>
    </article>
  );
}
