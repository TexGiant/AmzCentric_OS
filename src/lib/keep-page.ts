import { unstable_rethrow } from "next/navigation";

type State = { ok?: boolean; error?: string; message?: string };

/**
 * For forms whose server action does slow work. If the action's answer never arrives (time limit,
 * dropped connection, a deploy in between), Next.js throws in the browser and the error screen
 * replaces the whole page. This shows the problem next to the button instead.
 */
export function keepPage<S extends State>(action: (state: S, form: FormData) => Promise<S>) {
  return async (state: S, form: FormData): Promise<S | State> => {
    try {
      return await action(state, form);
    } catch (e) {
      unstable_rethrow(e); // redirects and not-found are not failures
      console.error("form action got no answer", e);
      return { error: "No answer from the server, so this may not have finished. Refresh the page to see what was saved, then try again." };
    }
  };
}
