// Application contracts use the core package's pinned Zod 4, independently of
// wallet SDKs that still require Zod 3. Never mix schemas from those runtimes.
export { z } from 'zod';
