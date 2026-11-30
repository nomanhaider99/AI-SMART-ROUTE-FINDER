import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CONSISTENCY_CONDITIONS,
  ENVIRONMENT_PROPERTIES,
  PEAS,
  PROBLEM_ELEMENTS,
} from '@trf/shared';

const plan = readFileSync(new URL('../../../PLAN.md', import.meta.url), 'utf8').replaceAll(
  '\r\n',
  '\n',
);
const section = plan.slice(plan.indexOf('## 1A.'), plan.indexOf('## 2.'));
/** PLAN.md text without Markdown emphasis and code marks. */
const plain = section.replaceAll('**', '').replaceAll('`', '');

describe('the app copy of PLAN.md section 1A', () => {
  it('has exactly the rows of the table, word for word', () => {
    const rows = plain
      .split('\n')
      .filter((line) => line.startsWith('| ') && !line.startsWith('| Element'))
      .map((line) => {
        const [, element, definition] = line.split('|').map((cell) => cell.trim());
        return { element, definition };
      });
    expect(PROBLEM_ELEMENTS.map(({ element, definition }) => ({ element, definition }))).toEqual(
      rows,
    );
  });

  it('has the same consistency conditions, PEAS and environment properties', () => {
    for (const condition of CONSISTENCY_CONDITIONS) expect(plain).toContain(`- ${condition}`);
    for (const { part, definition } of PEAS) expect(plain).toContain(`- ${part}: ${definition}`);
    expect(plain).toContain(ENVIRONMENT_PROPERTIES);
    expect(plain.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(
      CONSISTENCY_CONDITIONS.length + PEAS.length,
    );
  });
});
