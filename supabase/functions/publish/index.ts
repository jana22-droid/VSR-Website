// Server function "publish" (build context D12, PUB-2): the website's edits as one GitHub commit. Called only by the
// gatekeeper (GATEWAY_SECRET) with the signed-in user's token. The logic lives in ../_shared/publish.ts.
import { publish, publishSettingsFrom } from '../_shared/publish.ts';

Deno.serve(publish(publishSettingsFrom((name) => Deno.env.get(name))));
