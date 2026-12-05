// Server function "second-factor" (build context D12): the sign-in limits, whether an email code is needed, and the
// code itself. Called only by the gatekeeper (GATEWAY_SECRET). The logic lives in ../_shared/handlers.ts.
import { secondFactor, settingsFrom } from '../_shared/handlers.ts';

Deno.serve(secondFactor(settingsFrom((name) => Deno.env.get(name))));
