import React from 'react';
import {createRoot} from 'react-dom/client';
import {AuthenticatedApp} from './acenta/AuthenticatedApp';
import {AuthController} from './acenta/auth';
import {initAppearance} from './acenta/theme';
import './acenta/style.css';
initAppearance();
// Session authority comes exclusively from the server's HttpOnly cookie.
createRoot(document.getElementById('root')!).render(<AuthenticatedApp auth={new AuthController()}/>);
