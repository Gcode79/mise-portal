import { mount } from 'svelte';
import '../../src/lib/theme.css';
import AppSidebar from '../../src/lib/components/AppSidebar.svelte';

mount(AppSidebar, {
	target: /** @type {HTMLElement} */ (document.getElementById('app')),
	props: {
		active: 'projects',
		studioName: 'Harbor Lane Studio',
		cardSubline: 'owner@example.com',
		projectId: '7bab0cc1-820d-4109-92ec-b8750ad4538f',
		projectName: 'II Delivery — TEMPLATE (duplicate per order)'
	}
});
