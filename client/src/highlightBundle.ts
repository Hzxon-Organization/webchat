import type { HLJSOptions, Mode } from 'highlight.js';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import makefile from 'highlight.js/lib/languages/makefile';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

hljs.registerLanguage('bash', bash);
hljs.registerLanguage('c', c);
hljs.registerLanguage('cpp', cpp);
hljs.registerLanguage('csharp', csharp);
hljs.registerLanguage('css', css);
hljs.registerLanguage('dockerfile', dockerfile);
hljs.registerLanguage('go', go);
hljs.registerLanguage('java', java);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('kotlin', kotlin);
hljs.registerLanguage('makefile', makefile);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('php', php);
hljs.registerLanguage('python', python);
hljs.registerLanguage('ruby', (api) => {
  const language = ruby(api);
  const heredoc = language.contains.flatMap((mode) => (mode as Mode).variants ?? []).find(({ begin }) => String(begin).startsWith('<<'))!;
  // highlight.js looks for a heredoc's end with \s*, which reads a run of empty lines once for each of its lines.
  heredoc.begin = String(heredoc.begin).replace('\\s*\\1', '[^\\S\\n]*\\1');
  return language;
});
hljs.registerLanguage('rust', rust);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('swift', swift);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('yaml', yaml);

const MAX_HTML_LENGTH = 200_000;
const MAX_DEPTH = 10;
let left = 0;
let depth = 0;

// highlight.js makes the HTML of an embedded language again for each language around it, and opens
// every element that a piece of it left open again in the next piece. It drops an illegal piece
// without a call to toHTML.
type EmitterConstructor = HLJSOptions['__emitter'];
const Emitter = hljs.highlight('', { language: 'json' })._emitter.constructor as EmitterConstructor;
hljs.configure({
  __emitter: class extends Emitter {
    level = ++depth;
    constructor(options: unknown) {
      super(options);
      if (depth > MAX_DEPTH) left = -1;
      if (left < 0) throw new Error('Too much HTML');
    }
    __addSublanguage(emitter: InstanceType<EmitterConstructor>, name: string) {
      depth = this.level;
      super.__addSublanguage(emitter, name);
    }
    toHTML() {
      const html = super.toHTML();
      left -= html.length;
      return html;
    }
  },
});

export default function highlight(code: string, language: string): string | null {
  left = MAX_HTML_LENGTH;
  depth = 0;
  const { value } = hljs.highlight(code, { language, ignoreIllegals: true });
  return left < 0 ? null : value;
}
