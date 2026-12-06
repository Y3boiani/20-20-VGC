/**
 * The one place the app talks to an LLM: Google Gemini on the free tier.
 *
 * Every call asks for JSON that matches a schema, so callers get typed data, never prose to parse.
 * The model only ever reasons over data the app hands it (usage stats, engine output, calcs);
 * anything it names is validated against that data before it reaches the page.
 */
import { ApiError, GoogleGenAI } from '@google/genai';

/** Best free model first; the lighter one has more free headroom when the first is rate limited. */
export const PRIMARY_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
export const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite';

export const KEY_HELP =
  'Written reviews and team ideas use Google Gemini, which is free. Get a key at https://aistudio.google.com/apikey, add GEMINI_API_KEY=your-key to .env.local in the project folder, then restart the app.';

export class LLMError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export function llmConfigured(): boolean {
  return !!process.env.GEMINI_API_KEY;
}

let client: GoogleGenAI | null = null;
function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new LLMError(KEY_HELP, 503);
  client ??= new GoogleGenAI({ apiKey });
  return client;
}

/** A JSON Schema the Gemini API accepts: keep to type/properties/required/items/enum/description. */
export type Schema = Record<string, unknown>;

export interface JSONRequest {
  system: string;
  prompt: string;
  schema: Schema;
  /** Higher for creative work (team ideas), lower for judgement (reviews). */
  temperature?: number;
  /** Per-model time limit, for calls the app can answer itself if Gemini is slow. */
  timeoutMs?: number;
}

/**
 * Hard cap per model attempt. Free-tier models are sometimes overloaded, and the SDK's own retries
 * back off for minutes; better to give up on one model quickly and ask the other.
 */
const ATTEMPT_MS = Number(process.env.GEMINI_TIMEOUT_MS) || 60_000;

class AttemptTimeout extends Error {}

/** After the primary model fails, skip it for a while instead of paying its timeout on every call. */
const COOLDOWN_MS = 5 * 60_000;
let primaryCoolingUntil = 0;

function isKeyProblem(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 401 || e.status === 403 || (e.status === 400 && /api key/i.test(e.message)));
}

export async function generateJSON<T>(req: JSONRequest): Promise<{ data: T; model: string }> {
  const ai = getClient();
  const both = PRIMARY_MODEL === FALLBACK_MODEL ? [PRIMARY_MODEL] : [PRIMARY_MODEL, FALLBACK_MODEL];
  const models = Date.now() < primaryCoolingUntil ? [FALLBACK_MODEL] : both;
  let last: unknown;
  for (const model of models) {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const call = ai.models.generateContent({
        model,
        contents: req.prompt,
        config: {
          systemInstruction: req.system,
          responseMimeType: 'application/json',
          responseJsonSchema: req.schema,
          temperature: req.temperature ?? 0.4,
          abortSignal: abort.signal,
          httpOptions: { timeout: req.timeoutMs ?? ATTEMPT_MS, retryOptions: { attempts: 2, initialDelay: 1, maxDelay: 3 } },
        },
      });
      const limit = req.timeoutMs ?? ATTEMPT_MS;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { abort.abort(); reject(new AttemptTimeout(`${model} took too long`)); }, limit);
      });
      const res = await Promise.race([call, timeout]);
      const text = res.text;
      if (!text) throw new LLMError('Gemini returned an empty answer. Try again.', 502);
      try {
        return { data: JSON.parse(text) as T, model };
      } catch {
        throw new LLMError('Gemini returned an answer that could not be read. Try again.', 502);
      }
    } catch (e) {
      last = e;
      // A bad key fails the same way on every model; anything else (overload, quota, timeout,
      // a retired model id, an unreadable answer) is worth one try on the other model.
      if (isKeyProblem(e)) throw toLLMError(e);
      if (model === PRIMARY_MODEL && models.length > 1) primaryCoolingUntil = Date.now() + COOLDOWN_MS;
      console.warn(`[gemini] ${model} failed, ${model === models[models.length - 1] ? 'giving up' : 'trying the fallback'}:`, e instanceof Error ? e.message.slice(0, 200) : e);
    } finally {
      clearTimeout(timer);
    }
  }
  throw toLLMError(last);
}

export function toLLMError(e: unknown): LLMError {
  if (e instanceof LLMError) return e;
  if (e instanceof AttemptTimeout) return new LLMError('Gemini is very busy right now and took too long to answer. Try again in a minute.', 504);
  if (e instanceof ApiError) {
    if (e.status === 400 && /api key/i.test(e.message)) return new LLMError(`That Gemini API key was not accepted. ${KEY_HELP}`, 401);
    if (e.status === 401 || e.status === 403) return new LLMError(`That Gemini API key was not accepted. ${KEY_HELP}`, 401);
    if (e.status === 429) return new LLMError('The free Gemini quota is used up for now. It resets daily (midnight Pacific); try again later.', 429);
    if (e.status === 503) return new LLMError('Gemini is very busy right now. Try again in a minute.', 503);
    return new LLMError(`Gemini could not answer (error ${e.status}). Try again in a moment.`, 502);
  }
  return new LLMError(e instanceof Error ? e.message : String(e), 500);
}
