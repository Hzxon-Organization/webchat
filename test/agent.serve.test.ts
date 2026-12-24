import { serveTests } from './agentServe.ts';
import { agentSuite } from './agentSuite.ts';

agentSuite([['Serve', serveTests]]);
