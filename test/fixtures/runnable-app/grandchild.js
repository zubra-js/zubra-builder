// Starts a process of its own that would run for a minute, says its pid, and waits: stopping
// the run must stop that one too.
import { spawn } from 'node:child_process';

const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
console.log(`grandchild ${child.pid}`);
setTimeout(() => {}, 60000);
