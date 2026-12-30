# Authentication

The `auth` export holds two middleware: `auth.bearer()` for API tokens and `auth.hmac()` for signed webhooks. Add them to a route's `middleware` list (see [Routing](./routing.md#per-route-middleware)).

Both reject requests by throwing [error classes](./errors.md), so their responses come back as JSON. `createServer()` installs the error handler that does this. If you mount them on your own Express app, add `app.use(errorHandler)` after your routes.

## Bearer auth

Checks an `Authorization: Bearer <token>` header against a map of named consumers. On success, `req.consumer` is set to the matching consumer's name.

```ts
import { ApiRoute, auth } from '@vulps22/pathfinder';

export const route: ApiRoute = {
  middleware: [
    auth.bearer({
      consumers: {
        billingService: process.env.BILLING_SERVICE_TOKEN,
        adminDashboard: process.env.ADMIN_DASHBOARD_TOKEN,
      },
      blockedInEnvironment: { production: ['adminDashboard'] },
      environment: process.env.ENVIRONMENT,
    }),
  ],
  get: async (req, res) => {
    res.status(200).json({ calledBy: req.consumer }); // "billingService"
  },
};
```

### Options

| Option | Type | Description |
|---|---|---|
| `consumers` | `Record<string, string \| undefined>` | Consumer name to token. Entries with an empty or missing token are skipped, so an unset environment variable never matches. |
| `blockedInEnvironment` | `Record<string, string[]>` | Optional. Environment name to the consumers refused there. |
| `environment` | `string` | Optional. The current environment. Defaults to `process.env.ENVIRONMENT`. |

### Responses

| Situation | Response |
|---|---|
| No header, or it doesn't start with `Bearer ` | `401 { "error": "Missing or malformed Authorization header" }` |
| Token matches no consumer | `401 { "error": "Invalid token" }` |
| Token matches a consumer blocked in this environment | `403 { "error": "Forbidden" }` |

The `403` is deliberately generic and doesn't name the consumer or the environment. Tokens are compared in constant time, so response timing doesn't leak how much of a token was right.

## HMAC signature auth

Verifies an HMAC signature over the request body, the way services like GitHub, Stripe and Shopify sign webhooks. It uses SHA-256 and hex by default, and both can be changed with `algorithm` and `encoding`. Signatures are compared in constant time.

`rawBody()` must run first so the exact bytes that were signed are available. It reads any content type, so form-encoded webhooks such as Slack's work too.

```ts
import { ApiRoute, auth, rawBody } from '@vulps22/pathfinder';

export const route: ApiRoute = {
  middleware: [
    rawBody(),
    auth.hmac({
      secret: process.env.GITHUB_WEBHOOK_SECRET!,
      header: 'x-hub-signature-256',
      parseSignature: value => value.replace('sha256=', ''),
      replay: false, // GitHub doesn't send a timestamp
    }),
  ],
  post: async (req, res) => {
    const event = JSON.parse(req.body.toString());
    res.status(204).send();
  },
};
```

Shopify signs with SHA-256 too, but sends the signature in base64, so set `encoding`:

```ts
// routes/webhooks/shopify.ts
export const route: ApiRoute = {
  middleware: [
    rawBody(),
    auth.hmac({
      secret: process.env.SHOPIFY_WEBHOOK_SECRET!,
      header: 'x-shopify-hmac-sha256',
      encoding: 'base64',
      replay: false, // Shopify doesn't send a timestamp
    }),
  ],
  post: async (req, res) => {
    const order = JSON.parse(req.body.toString());
    res.status(200).send();
  },
};
```

Intercom signs with SHA-1 and sends `sha1=<hex>`, so set `algorithm`:

```ts
// routes/webhooks/intercom.ts
auth.hmac({
  secret: process.env.INTERCOM_CLIENT_SECRET!,
  header: 'x-hub-signature',
  algorithm: 'sha1',
  parseSignature: value => value.replace('sha1=', ''),
  replay: false, // Intercom doesn't send a timestamp
}),
```

`auth.hmac()` throws when it's created with an empty or missing `secret`, or an `algorithm` Node doesn't support, so a misconfigured environment fails at startup instead of accepting forged signatures.

### Options

| Option | Type | Description |
|---|---|---|
| `secret` | `string` | The shared signing secret. Required and non-empty. |
| `header` | `string` | The header carrying the signature. |
| `parseSignature` | `(value: string) => string` | Optional. Pulls the signature out of the header value, e.g. stripping a `sha256=` prefix. |
| `algorithm` | `string` | Optional, default `'sha256'`. Any HMAC algorithm Node's `crypto` supports, e.g. `'sha1'` or `'sha512'`. |
| `encoding` | `'hex' \| 'base64'` | Optional, default `'hex'`. How the signature in the header is encoded. |
| `replay` | `HmacReplayOptions \| false` | Turns on [replay protection](#replay-protection), or `false` to leave it off. If you leave it out, it stays off and a [warning](#startup-warning) is logged at startup. |

### Responses

| Situation | Response |
|---|---|
| Signature header missing | `401 { "error": "Missing <header> header" }` |
| `rawBody()` didn't run first, or didn't read this content type | `500 { "error": "Internal Server Error" }`, with the reason in the server log |
| Signature doesn't match | `401 { "error": "Invalid signature" }` |

### Startup warning

If `replay` isn't set either way, `auth.hmac()` logs this once when it's created:

```
[pathfinder] auth.hmac() was created without replay protection. Signed requests can be resent and will be accepted again. Set `replay: { timestampHeader: '...' }` to turn it on, or `replay: false` if your sender doesn't support timestamps.
```

The middleware still works as before; the warning is there so nobody runs without replay protection by accident. Some senders, such as GitHub and Shopify, don't send a timestamp, so replay protection can't be used with them. Set `replay: false` to say so and silence the warning:

```ts
auth.hmac({
  secret: process.env.SHOPIFY_WEBHOOK_SECRET!,
  header: 'x-shopify-hmac-sha256',
  encoding: 'base64',
  replay: false, // Shopify doesn't send a timestamp
}),
```

### Replay protection

By default, a captured signed request can be sent again and will still pass. If the sender includes a timestamp header, turn on `replay` to block that:

```ts
auth.hmac({
  secret: process.env.STRIPE_WEBHOOK_SECRET!,
  header: 'x-signature',
  replay: {
    timestampHeader: 'x-timestamp', // Unix time in seconds
    toleranceSeconds: 300,          // default: 5 minutes either side of now
  },
}),
```

With `replay` on:

- The signature must cover the timestamp as well as the body. By default the signed string is `<timestamp>.<body>` (Stripe's format). Use `signedPayload(timestamp, body)` to match other formats, such as Slack's `v0:<timestamp>:<body>`.
- A missing timestamp gets `401 { "error": "Missing <timestampHeader> header" }`.
- A malformed or out-of-window timestamp gets `401 { "error": "Request timestamp outside tolerance" }`.
- Each accepted request is remembered until its timestamp leaves the window, so sending it again gets `401 { "error": "Request already processed" }`.

| `replay` option | Type | Description |
|---|---|---|
| `timestampHeader` | `string` | The header carrying the Unix timestamp in seconds. |
| `toleranceSeconds` | `number` | Optional. How far from now a timestamp may be. Default `300`. Must be positive. |
| `signedPayload` | `(timestamp: string, body: Buffer) => Buffer \| string` | Optional. Builds the bytes the signature covers. |
| `store` | `ReplayStore` | Optional. Where seen requests are recorded. Defaults to `auth.memoryReplayStore()`. |

#### Running several instances

The default store is in memory, so it only protects a single process. With more than one instance, pass a shared `store`. Its `add(key, expiresAt)` must atomically record the key and return `false` if it was already there. With Redis:

```ts
replay: {
  timestampHeader: 'x-timestamp',
  store: {
    add: async (key, expiresAt) =>
      (await redis.set(`hmac:${key}`, '1', { NX: true, PXAT: expiresAt })) === 'OK',
  },
},
```
