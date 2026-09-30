// Shared plan catalog. Client-safe: no secrets here.
// Stripe price IDs stay in server env vars (see PLAN_PRICE_ENV mapping).
export const PLANS = {
	solo: {
		key: 'solo',
		name: 'Solo',
		price: 29,
		clientLimit: 5,
		// Milestones per project. Payment-gating works at every tier; volume scales.
		milestoneLimit: 3,
		tagline: 'For freelancers getting started',
		features: ['Up to 5 active clients', 'Branded client portal', 'File vault & milestones', 'Email support']
	},
	studio: {
		key: 'studio',
		name: 'Studio',
		price: 49,
		clientLimit: 25,
		milestoneLimit: 10,
		tagline: 'For growing agencies',
		features: ['Up to 25 active clients', 'Everything in Solo', 'Priority support']
	},
	whitelabel: {
		key: 'whitelabel',
		name: 'White-Label',
		price: 99,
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
