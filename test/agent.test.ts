import fs from 'node:fs/promises';
import type { World } from './agentHelpers.ts';
import { agentSuite } from './agentSuite.ts';

// Under --test-force-exit, node exits once every test it knows has ended, so a test that a module registers
// as it loads, outside its default export, can end the run before the others start.
const modules = (await fs.readdir(import.meta.dirname)).filter((file) => /^agent\w+\.ts$/.test(file) && file !== 'agentServe.ts').sort();
const features = (await Promise.all(modules.map(async (file) => [file.slice(5, -3), (await import(`./${file}`)).default as ((w: World) => void) | undefined] as const))).filter(
  (feature): feature is readonly [string, (w: World) => void] => !!feature[1],
);

agentSuite(features);
