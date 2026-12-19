import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FILE_PATHS, overlaps, withAllFiles, type Pull } from '../shared/overlap.ts';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const number = Number(process.argv[2]);
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const listed: Pull[] = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  // `gh pr list` asks GraphQL, so this pull request and the earlier ones it is compared with are read again from REST.
  const open = await withAllFiles(listed, async (n) => execFileSync('gh', ['api', '--paginate', `repos/{owner}/{repo}/pulls/${n}/files`, '--jq', FILE_PATHS], { encoding: 'utf8' }), number);
  const pull = open.find((candidate) => candidate.number === number);
  if (!pull) {
    console.error(`::error::Pull request #${number} is not in the list of open pull requests.`);
    process.exit(1);
  }
  const found = overlaps(pull, open);
  for (const { number: other, files } of found) {
    console.error(
      `::warning::#${pull.number} and the earlier #${other} both change ${files.join(', ')}. ` +
        `Wait for #${other} to merge, or agree the order with its author.`,
    );
  }
  if (found.length === 0) console.log(`#${pull.number} shares no file with an earlier open pull request.`);
}
