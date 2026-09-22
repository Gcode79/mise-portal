// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { Queue } from '@cloudflare/workers-types';
import type { User, SupabaseClient } from '@supabase/supabase-js';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			user: User | null;
			supabase: SupabaseClient;
		}
		// interface PageData {}
		// interface PageState {}
		interface Platform {
			env: {
				PORTAL_EVENTS_QUEUE: Queue;
			};
		}
	}
}

export {};
