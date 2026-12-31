import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { DataBrowser } from './DataBrowser';
import './data.css';

createRoot(document.getElementById('root') as HTMLElement).render(<StrictMode><DataBrowser /></StrictMode>);
