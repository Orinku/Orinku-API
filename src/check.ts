import * as anilink from './adapters/anilink.js';
import * as indexer from './adapters/indexer.js';
import { closeAll, metaSql } from './db/clients.js';

/** `npm run check`: connect to each of the three databases separately and say what is wrong. */
async function step(label: string, fn: () => Promise<string>): Promise<boolean> {
  try {
    console.log(`  OK    ${label}: ${await fn()}`);
    return true;
  } catch (error) {
    console.log(`  FAIL  ${label}: ${(error as Error).message}`);
    return false;
  }
}

const results = [
  await step('meta     connect', async () => {
    await metaSql`SELECT 1`;
    return 'connected';
  }),
  await step('indexer  schema', async () => {
    await indexer.checkSchema();
    return 'anilist_catalog has the columns we need';
  }),
  await step('indexer  titles', async () => `${await indexer.countTitles()} rows in anilist_catalog`),
  await step('anilink  schema', async () => {
    await anilink.checkSchema();
    return 'anime has the columns we need';
  }),
  await step('anilink  artwork query', async () => {
    const found = await anilink.fetchArtworks([1, 2, 3]);
    return `ran the real batch query (${found.size} of 3 sample ids have artworks)`;
  }),
  await step('anilink  titles', async () => `${await anilink.countTitles()} rows in anime`)
];
await closeAll();
console.log(results.every(Boolean) ? '\nAll good.' : '\nSomething needs fixing (see FAIL lines).');
process.exitCode = results.every(Boolean) ? 0 : 1;
