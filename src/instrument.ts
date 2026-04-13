import * as Sentry from "@sentry/node";

Sentry.init({
    dsn: "https://examplePublicKey@o0.ingest.sentry.io/0",
    tracesSampleRate: 0.1,
    debug: true
});