// `--test-force-exit` waits only for a destination with a `close`, which stdout lacks, and drops what stdout still
// holds. Node waits for stdout itself from 26.15.1 on, but not in Electron 45's Node 24.
Object.assign(process.stdout, { close: (done: () => void) => process.stdout.write('', done) });
