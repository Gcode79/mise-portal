// Shared plan catalog. Client-safe: no secrets here.
// Stripe price IDs stay in server env vars (see PLAN_PRICE_ENV mapping).
export const PLANS = {
	solo: {
		key: 'solo',
		name: 'Solo',
		price: 29,
		yearly: 290,
		clientLimit: 5,
		// Milestones per project. Payment-gating works at every tier; volume scales.
		milestoneLimit: 3,
		tagline: 'For solo studios getting started',
		features: ['Up to 5 active clients', 'Branded client portal', 'File vault & milestones', 'Email support']
	},
	studio: {
		key: 'studio',
		name: 'Studio',
		price: 49,
		yearly: 490,
		clientLimit: 25,
		milestoneLimit: 10,
		tagline: 'For growing studios',
		features: ['Up to 25 active clients', 'Everything in Solo', 'Priority support']
	},
	whitelabel: {
		key: 'whitelabel',
		name: 'White-Label',
		price: 99,
		yearly: 990,
		clientLimit: null,
		milestoneLimit: null,
		tagline: 'Your brand, front and center',
		features: ['Unlimited clients', 'Remove Mise branding', 'Onboarding call']
	}
};

export const PLAN_ORDER = ['solo', 'studio', 'whitelabel'];

// Maps plan key -> env var name holding the Stripe recurring price ID.
export const PLAN_PRICE_ENV = {
	solo: 'STRIPE_PRICE_SOLO',
	studio: 'STRIPE_PRICE_STUDIO',
	whitelabel: 'STRIPE_PRICE_WHITELABEL'
};

// Maps plan key -> env var name holding the Stripe ANNUAL price ID.
// Annual price IDs are created in the Stripe Dashboard (Joshua owns it);
// until set, annual checkout and annual affiliate math stay dormant.
export const PLAN_ANNUAL_PRICE_ENV = {
	solo: 'STRIPE_PRICE_SOLO_ANNUAL',
	studio: 'STRIPE_PRICE_STUDIO_ANNUAL',
	whitelabel: 'STRIPE_PRICE_WHITELABEL_ANNUAL'
};
