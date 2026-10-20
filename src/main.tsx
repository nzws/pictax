import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { selectBackend } from './api/select-backend';
import { App } from './app';

import './index.css';

const root = document.querySelector('#root');
if (root === null) {
  throw new Error('#root element missing from index.html');
}
const backend = await selectBackend();
createRoot(root).render(
  <StrictMode>
    <App backend={backend} />
  </StrictMode>,
);
