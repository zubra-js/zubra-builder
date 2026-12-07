import { Hono } from 'hono';
import { bindForms, type FormOptions } from '../../shared/index.ts';
import { signIn, signOut } from '../application/sessions.ts';
import type { AccountsDeps } from '../application/ports.ts';

const MESSAGES = {
  'wrong-password': 'That email and password don\'t match.',
};

export function accountsRoutes({ deps, actorOf }: { deps: AccountsDeps; actorOf: FormOptions['actorOf'] }) {
  const app = new Hono();
  const { post } = bindForms(app, { actorOf, messages: MESSAGES });

  post('/accounts/sign-in', (actorId, form) => signIn(deps, actorId, { email: form.email ?? '', password: form.password ?? '' }), {
    done: '/orders',
    back: '/accounts/sign-in',
    message: 'Welcome back.',
  });

  post('/accounts/sign-out', (actorId, form) => signOut(deps, actorId, { sessionId: form.session ?? '' }), {
    done: '/accounts/sign-in',
    back: '/orders',
    message: 'Signed out.',
  });

  return app;
}
