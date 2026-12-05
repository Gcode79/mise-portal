// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { Queue } from '@cloudflare/workers-types';
import type { User, SupabaseClient } from '@supabase/supabase-js';

declare global {
	namespace App {
		interface Error {
			/** Correlation id from the exception-capture hook (PR #220):
			 *  present on unexpected (5xx) errors, absent otherwise. */
			errorId?: string;
		}
		interface Locals {
			user: User | null;
			supabase: SupabaseClient;
			/** White-label tenant resolved from the Host header (null on canonical hosts). */
			tenant: { agency_id: string; domain: string; studio_name: string | null } | null;
		}
		// interface PageData {}
		// interface PageState {}
		interface Platform {
			env: {
				PORTAL_EVENTS_QUEUE: Queue;
			};
			/** Cloudflare request properties (supplied by adapter-cloudflare):
			 *  timezone is the visitor's IANA zone, used for Billing-panel dates. */
			cf?: { timezone?: string };
		}
	}
}

export {};
