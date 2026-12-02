import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const app = initializeApp({ projectId: process.env.VITE_FIREBASE_PROJECT_ID || 'goddog-shop' }, 'shop-api');
export const tokenVerifier = getAuth(app);
export const inventoryDatabase = getFirestore(app, process.env.VITE_FIREBASE_DATABASE_ID || 'ai-studio-printcore3d-e440897e-fa15-4ea7-94c2-6c136dcf17c4');
