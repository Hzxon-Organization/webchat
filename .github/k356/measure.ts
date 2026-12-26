// Temporary, for K-356: the processor time of 32K characters in one text against that of the same count in 32 texts, for each version of the splitter.
const texts: ((n: number) => string)[] = [
  (n) => '**a'.repeat(n / 3), (n) => ' **a'.repeat(n / 4), (n) => `${'x**a'.repeat(n / 4)}a** `, (n) => '$'.repeat(n), (n) => `$$a${'x'.repeat(n)}`,
];
type Split = (text: string) => unknown;
const once = (split: Split, all: string[]) => {
  const before = process.cpuUsage();
  for (const text of all) split(text);
  const { user, system } = process.cpuUsage(before);
  return user + system;
};
const least = (split: Split, all: string[]) => Math.min(...Array.from({ length: 5 }, () => once(split, all)));
for (const version of process.argv.slice(2)) {
  const { chatSpans } = await import(version);
  const seen = texts.map(() => [] as number[]);
  for (let round = 0; round < (version.includes('client') ? 40 : 2); round++) {
    texts.forEach((make, i) => seen[i]!.push(least(chatSpans, [make(32_000)]) / least(chatSpans, Array(32).fill(make(1_000)))));
  }
  for (const [i, all] of seen.entries()) console.log(version.split('/').at(-1), JSON.stringify(texts[i]!(8).slice(0, 5)), 'one text costs', Math.min(...all).toFixed(2), 'to', Math.max(...all).toFixed(2), 'times 32 short ones');
}
