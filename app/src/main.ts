import { mount } from 'svelte';
import '@fontsource-variable/manrope';
import App from './App.svelte';
import './lib/theme.svelte'; // applies the saved theme before first paint
import './styles.css';

const app = mount(App, { target: document.getElementById('app')! });

export default app;
