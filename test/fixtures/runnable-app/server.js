// A page on PORT (the helper picks it), until stopped.
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 3000);
createServer((req, res) => res.writeHead(200, { 'content-type': 'text/plain' }).end(`runnable-app at ${req.url}`))
  .listen(port, '127.0.0.1', () => console.log(`\u001b[32mlistening\u001b[0m on ${port}`));
