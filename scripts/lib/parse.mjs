// The content files' reader and writer live in supabase/functions/_shared/parse.mjs, so that the build, the tests and
// the website's publish function (Stage 6, PUB-2) all use the very same file. Supabase sends a server function only the
// files inside supabase/functions, so the one copy has to live there.
export * from '../../supabase/functions/_shared/parse.mjs';
