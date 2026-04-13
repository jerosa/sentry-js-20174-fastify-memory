import * as Sentry from "@sentry/node";
import { nodeProfilingIntegration } from "@sentry/profiling-node";

Sentry.init({
  dsn: "https://examplePublicKey@o0.ingest.sentry.io/0",
  tracesSampleRate: 0.1,
  integrations: [nodeProfilingIntegration()],
  profilesSampleRate: 1.0,
  debug: true,
});
