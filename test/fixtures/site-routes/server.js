// The bakery's public site on plain node:http: pages come from components/routes/, and the one
// form (a visit request) is handled by hand below.
import { createServer } from 'node:http';
import { createZubra } from '@zubra/server';
import { createRouter } from '@zubra/router';

const zubra = createZubra({ components: 'components' });
const router = await createRouter({ zubra, components: 'components' });

createServer(async (req, res) => {
  if (zubra.handle(req, res)) return;
  if (await router.handle(req, res)) return;
  if (req.method === 'POST' && req.url === '/visit/request') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const form = new URLSearchParams(body);
    console.log('visit request from', form.get('name'));
    res.writeHead(303, { location: '/visit?sent=1' }).end();
    return;
  }
  await router.notFound(req, res);
}).listen(Number(process.env.PORT ?? 3000));
