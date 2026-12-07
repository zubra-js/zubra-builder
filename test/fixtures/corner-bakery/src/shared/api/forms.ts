// The form binder. Every feature's routes use it: `const { post } = bindForms(app, options)`, then
// `post("/path", (actor, form, params) => useCase(...), { done, back })`. A post runs the use case and
// answers 303 (post, redirect, get): to `done` with ?done=<message> when it worked, back to `back`
// with ?problem=<message> when it didn't.
import type { Context, Hono } from 'hono';
import type { Result } from '../domain/result.ts';

export type Actor = { id: string; name: string } | null;

export interface FormOptions {
  actorOf(c: Context): Promise<Actor>;
  messages: Record<string, string>;
}

type Handle = (actorId: string, form: Record<string, string>, params: Record<string, string>) => Promise<Result<unknown>> | Result<unknown>;

interface Where {
  done: string | ((params: Record<string, string>) => string);
  back: string | ((params: Record<string, string>) => string);
  message?: string;
}

const place = (to: Where['done'], params: Record<string, string>) => (typeof to === 'function' ? to(params) : to);

export function bindForms(app: Hono, options: FormOptions) {
  function post(path: string, handle: Handle, where: Where) {
    app.post(path, async (c) => {
      const actor = await options.actorOf(c);
      const form = Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]));
      const params = c.req.param() as Record<string, string>;
      const result = await handle(actor?.id ?? 'anyone', form, params);
      if (result.ok) {
        const message = where.message ?? 'Saved.';
        return c.redirect(`${place(where.done, params)}?done=${encodeURIComponent(message)}`, 303);
      }
      const problem = options.messages[result.problem] ?? 'Something went wrong. Try again.';
      return c.redirect(`${place(where.back, params)}?problem=${encodeURIComponent(problem)}`, 303);
    });
  }
  return { post };
}
