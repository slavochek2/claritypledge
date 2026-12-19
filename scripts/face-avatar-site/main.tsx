/**
 * @file main.tsx
 * @description The face avatar as a page of its own, for people without our dev server: no analytics, no accounts, no
 * testing buttons. The app's own pages do not load it.
 */
import { createRoot } from 'react-dom/client';
import '@/index.css';
import { FaceAvatarPrototype } from '@/app/tree/face-avatar/FaceAvatarPrototype';

const root = document.getElementById('root');
if (!root) throw new Error('No #root element.');
createRoot(root).render(<FaceAvatarPrototype guest />);
