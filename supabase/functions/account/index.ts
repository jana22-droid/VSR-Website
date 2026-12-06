// Server function "account" (build context D12): "Sign out everywhere" and the password-changed notice. Called only
// by the gatekeeper (GATEWAY_SECRET). The logic lives in ../_shared/handlers.ts.
import { account, settingsFrom } from '../_shared/handlers.ts';

Deno.serve(account(settingsFrom((name) => Deno.env.get(name))));
