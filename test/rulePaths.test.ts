import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

// Claude Code loads a file of .claude/rules/ when it reads a file that one of its `paths:` matches,
// and a path matched by no file gets no rules at all. AGENTS.md says a new source file goes into
// its area's list (K-113): these tests are what makes that stick.

const RULES = '.claude/rules';
// The folders whose every file belongs to an area. A file in one of them that no rule file lists
// is a file whose area's constraints Claude Code never loads. `desktop/` is one area behind one
// `desktop/**`, so it is here only to keep that pattern from being removed.
const SOURCE = ['server/', 'client/src/', 'shared/', 'agent/', 'scripts/', 'desktop/', 'test/'];

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 << 20 })
  .split('\0')
  .filter(Boolean);

/** The `paths:` entries of a rule file's frontmatter. */
function pathsOf(file: string): string[] {
  const front = /^---\n([\s\S]*?)\n---/.exec(readFileSync(`${RULES}/${file}`, 'utf8'))?.[1] ?? '';
  return [...front.matchAll(/^\s+-\s+"([^"]+)"\s*$/gm)].map((m) => m[1]!);
}

/**
 * Claude Code's documented gitignore-style matching: a pattern with a slash is anchored at the
 * repository root, and one without matches at any depth. `*` stays inside a folder, and `**` crosses
 * them. `path.matchesGlob` skips dot folders and dot files, which these patterns must match, so
 * this builds the expression itself.
 */
function matcher(pattern: string): (file: string) => boolean {
  const anchored = pattern.includes('/');
  const source = pattern
    .replace(/^\//, '')
    .split(/(\*\*\/|\*\*|\*)/)
    .map((part) => {
      if (part === '**/') return '(?:.*/)?';
      if (part === '**') return '.*';
      if (part === '*') return '[^/]*';
      return part.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  const re = new RegExp(`^${anchored ? '' : '(?:.*/)?'}${source}$`);
  return (file) => re.test(file);
}

const rules = readdirSync(RULES)
  .filter((name) => name.endsWith('.md'))
  .map((name) => ({
    name,
    patterns: pathsOf(name).map((pattern) => ({ pattern, matches: matcher(pattern) })),
  }));

describe('the paths of .claude/rules/ (K-113)', () => {
  test('every rule file lists its paths', () => {
    assert.deepEqual(
      rules.filter((rule) => rule.patterns.length === 0).map((rule) => rule.name),
      [],
    );
  });

  test('every source file is listed by at least one rule file', () => {
    const unlisted = tracked.filter(
      (file) => SOURCE.some((root) => file.startsWith(root)) && !rules.some((rule) => rule.patterns.some((p) => p.matches(file))),
    );
    assert.deepEqual(unlisted, [], 'add each file to the paths of the rule file for its area');
  });

  test('a wildcard never matches a file that another rule file lists by name', () => {
    const clashes: string[] = [];
    for (const rule of rules) {
      for (const { pattern, matches } of rule.patterns.filter((p) => p.pattern.includes('*'))) {
        for (const other of rules.filter((o) => o !== rule)) {
          for (const named of other.patterns.filter((p) => !p.pattern.includes('*'))) {
            for (const file of tracked.filter((f) => matches(f) && named.matches(f))) {
              clashes.push(`${rule.name} "${pattern}" matches ${file}, which ${other.name} lists`);
            }
          }
        }
      }
    }
    assert.deepEqual(clashes, [], 'name the files in the area that owns them, so a folder pattern has one owner');
  });

  test('every pattern matches a tracked file', () => {
    const dead = rules.flatMap((rule) =>
      rule.patterns.filter((p) => !tracked.some(p.matches)).map((p) => `${rule.name} "${p.pattern}"`),
    );
    assert.deepEqual(dead, [], 'a renamed or deleted file leaves its entry behind');
  });

  test('the matcher follows the gitignore rules', () => {
    const cases: [string, string, boolean][] = [
      ['client/src/*.tsx', 'client/src/App.tsx', true],
      ['client/src/*.tsx', 'client/src/ui/Menu.tsx', false],
      ['client/src/**/*.module.css', 'client/src/a.module.css', true],
      ['client/src/**/*.module.css', 'client/src/ui/b/a.module.css', true],
      ['client/src/ui/**', 'client/src/ui/x/y.tsx', true],
      ['/package.json', 'package.json', true],
      ['/package.json', 'desktop/package.json', false],
      ['package.json', 'desktop/package.json', true],
      ['tsconfig*.json', 'tsconfig.base.json', true],
      ['tsconfig*.json', '.design-sync/tsconfig.json', true],
      ['.github/**', '.github/workflows/ci.yml', true],
      ['agent/install.sh', 'agent/installXsh', false],
    ];
    for (const [pattern, file, expected] of cases) {
      assert.equal(matcher(pattern)(file), expected, `${pattern} on ${file}`);
    }
  });
});
