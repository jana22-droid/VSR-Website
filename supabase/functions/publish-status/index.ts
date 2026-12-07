// Server function "publish-status" (build context D12, PUB-3): where a publish stands, and "live" once the website
// carries its commit. Called only by the gatekeeper (GATEWAY_SECRET). The logic lives in ../_shared/publish.ts.
import { publishStatus, publishSettingsFrom } from '../_shared/publish.ts';

Deno.serve(publishStatus(publishSettingsFrom((name) => Deno.env.get(name))));
