// Unipile adapter: sends approved outreach from the founder's OWN connected
// LinkedIn / Gmail / Outlook accounts (relationship-first: messages come from a
// real person, not a bulk sender). Only reached after the HITL gate approves a
// draft, and only when all of these are set:
//   UNIPILE_API_KEY, UNIPILE_DSN (e.g. https://api1.unipile.com:13111),
//   UNIPILE_LINKEDIN_ACCOUNT_ID and/or UNIPILE_EMAIL_ACCOUNT_ID,
//   OUTREACH_LIVE_SEND=true
// Otherwise every send is simulated, so the demo never contacts anyone.
//
// Endpoints follow Unipile's v1 API (POST /api/v1/emails, /api/v1/chats,
// /api/v1/users/invite, GET /api/v1/users/{id}). Untested against a live key.
//
// LinkedIn caveat: Unipile works by acting as the logged-in user (not an
// official LinkedIn API), so we pace sends and cap volume per run.

const LINKEDIN_MIN_GAP_MS = 15_000; // Unipile recommends 10-20 s between messages
const LINKEDIN_MAX_PER_RUN = 20;

let lastLinkedInSend = 0;
let linkedInSentThisRun = 0;

const cfg = () => ({
  key: process.env.UNIPILE_API_KEY,
  dsn: process.env.UNIPILE_DSN?.replace(/\/$/, ""),
  li: process.env.UNIPILE_LINKEDIN_ACCOUNT_ID,
  mail: process.env.UNIPILE_EMAIL_ACCOUNT_ID,
  live: process.env.OUTREACH_LIVE_SEND === "true",
});

export function unipileReady(channel: "email" | "linkedin") {
  const c = cfg();
  return !!(c.key && c.dsn && c.live && (channel === "email" ? c.mail : c.li));
}

export function resetUnipileRun() {
  linkedInSentThisRun = 0;
}

async function call(path: string, init: RequestInit) {
  const c = cfg();
  const r = await fetch(`${c.dsn}/api/v1${path}`, {
    ...init,
    headers: { "X-API-KEY": c.key!, accept: "application/json", ...(init.headers ?? {}) },
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Unipile ${r.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}

export async function unipileEmail(to: { email: string; name?: string }, subject: string, body: string) {
  const c = cfg();
  const form = new FormData();
  form.append("account_id", c.mail!);
  form.append("to", JSON.stringify([{ identifier: to.email, display_name: to.name ?? "" }]));
  form.append("subject", subject);
  form.append("body", body.replace(/\n/g, "<br>"));
  await call("/emails", { method: "POST", body: form });
  return "Unipile email";
}

/** LinkedIn: message if already connected, otherwise a connection invite with a note (300 char cap). */
export async function unipileLinkedIn(profileUrl: string, text: string) {
  const c = cfg();
  if (linkedInSentThisRun >= LINKEDIN_MAX_PER_RUN) throw new Error(`LinkedIn cap of ${LINKEDIN_MAX_PER_RUN} per run reached`);
  const wait = lastLinkedInSend + LINKEDIN_MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const slug = profileUrl.match(/linkedin\.com\/in\/([^/?#]+)/)?.[1] ?? profileUrl;
  const user = await call(`/users/${encodeURIComponent(slug)}?account_id=${c.li}`, { method: "GET" });
  const providerId: string = user.provider_id;
  let transport: string;
  if (user.network_distance === "FIRST_DEGREE") {
    const form = new FormData();
    form.append("account_id", c.li!);
    form.append("attendees_ids", providerId);
    form.append("text", text);
    await call("/chats", { method: "POST", body: form });
    transport = "Unipile LinkedIn message";
  } else {
    await call("/users/invite", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider_id: providerId, account_id: c.li, message: text.slice(0, 300) }),
    });
    transport = "Unipile LinkedIn invite";
  }
  lastLinkedInSend = Date.now();
  linkedInSentThisRun++;
  return transport;
}
