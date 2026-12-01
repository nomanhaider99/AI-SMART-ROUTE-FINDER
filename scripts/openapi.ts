/** Writes docs/openapi.json. Run `npm run openapi` after changing the API. */
import { writeFile } from 'node:fs/promises';
import { REPO_ROOT } from '@trf/api/config';
import { buildOpenApi } from './lib/openapi';

await writeFile(`${REPO_ROOT}docs/openapi.json`, `${JSON.stringify(buildOpenApi(), null, 2)}\n`);
console.log('Wrote docs/openapi.json');
