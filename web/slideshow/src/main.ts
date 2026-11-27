import './fonts.css';
import { mount } from 'svelte';
import App from './App.svelte';

// Admin-editable theme (colors + custom CSS). Appended last so it loads after
// the app's own styles.
const theme = document.createElement('link');
theme.rel = 'stylesheet';
theme.href = '/theme.css';
document.head.appendChild(theme);

mount(App, { target: document.getElementById('app')! });
