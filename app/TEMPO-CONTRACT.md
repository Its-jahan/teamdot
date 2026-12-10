# What jdot needs from Tempo

> Live since 10 Dec 2026 (Ale): same paths as below. Access tokens last 24 h, and the refresh token changes on every refresh (jdot keeps the new one and never refreshes twice at once). Event ids look like `tg:<n>` and `figma:<id>`. `/me` returns `telegram_linked` instead of `telegram_username`. Telegram and Figma only for now; Plane later.

jdot 2 runs only on each person's computer. Nothing runs on a jdot server, and there's no bot key or database. Each person signs in to Tempo with their own Google account, and jdot reads only that person's events through that sign-in. jdot only reads from Tempo and never writes anything back.

The paths below are what jdot calls by default. If Tempo uses different paths, they can be changed in `config.json` without a new build.

## 1. Sign in from a local app (OAuth 2 + PKCE, loopback redirect)

jdot opens this page in the person's normal browser:

```
GET https://tempo.blazing.market/api/local/authorize
    ?response_type=code
    &client_id=teamdot-desktop
    &redirect_uri=http://127.0.0.1:47615/auth/callback   (port can change; always 127.0.0.1)
    &state=<random>
    &code_challenge=<base64url(sha256(verifier))>
    &code_challenge_method=S256
```

Tempo signs the person in with Google, as it does for Dots, and then redirects to:

```
http://127.0.0.1:<port>/auth/callback?code=<one-time code>&state=<same state>
```

jdot exchanges the code for a token:

```
POST /api/local/token   (JSON)
{ "grant_type": "authorization_code", "code": "...", "code_verifier": "...", "redirect_uri": "...", "client_id": "teamdot-desktop" }
-> { "access_token": "...", "refresh_token": "...", "expires_in": 3600,
     "user": { "name": "Jahan", "email": "..." } }

POST /api/local/token
{ "grant_type": "refresh_token", "refresh_token": "...", "client_id": "teamdot-desktop" }
-> { "access_token": "...", "expires_in": 3600 }
```

The token only needs read access to that person's own events.

A simpler form also works: if Tempo redirects back with `?access_token=...&state=...` instead of a code, jdot accepts it. For testing before the sign-in flow exists, a person can also paste a token into jdot.

## 2. Who am I

```
GET /api/local/me        Authorization: Bearer <token>
-> { "name": "Jahan", "email": "...", "telegram_username": "...", "sources": ["telegram", "figma", "plane"] }
```

## 3. Read my events (no public URL needed)

jdot polls this endpoint. If Tempo holds the request open for up to `wait` seconds when there's nothing new (long polling), new messages show up instantly. If it answers straight away, jdot asks again every 10 seconds.

```
GET /api/local/events?after=<cursor>&limit=100&wait=25        Authorization: Bearer <token>
GET /api/local/events?since=<ISO time>&limit=100&wait=25      (first time only: the last 24 hours)

-> {
  "events": [ ...oldest first... ],
  "cursor": "<pass back as ?after= next time>",
  "has_more": false
}
```

One event (only `id` is strictly required; everything else is shown if present):

```json
{
  "id": "unique and stable — used to avoid duplicates",
  "source": "telegram" | "figma" | "plane",
  "created_at": "2026-12-09T17:40:00+04:00",
  "sender": { "name": "Ale" },
  "chat": { "type": "private" | "group" | "supergroup", "title": "BB Design" },
  "text": "Jahan I'll call you in an hour",
  "title": "DSG-90 New landing",
  "url": "https://t.me/... | https://www.figma.com/... | https://plane.blazingbros.io/...",
  "outgoing": false
}
```

- `chat.type` (or `is_group: true/false`) decides whether the message shows as **Direct** or as a group message.
- `outgoing: true` marks messages the person sent themselves. jdot skips them.
- For Figma, `file: { "name": ... }` can replace `chat`. For Plane, `project` can replace it. Both are shown as the place.
- If Tempo already has a `summary` and `priority` (`high` | `normal` | `low`), jdot uses them instead of its own AI.
- **Figma comment threads:** send `comment_id` and, for replies, `parent_id` (the thread's first comment). jdot shows one card per thread in **Open comments**.
- **Resolved comments:** when a comment is resolved in Figma, send an event with the same `comment_id` and `resolved: true` (or `resolved_at`). jdot then closes that thread.
- A 401 response tells jdot the sign-in expired. jdot tries the refresh token first, then asks the person to sign in again.
