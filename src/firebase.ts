/// <reference types="vite/client" />
// src/firebase.ts
import { initializeApp } from "firebase/app";
import { getFirestore, setLogLevel } from "firebase/firestore";
import { CustomProvider, initializeAppCheck, ReCaptchaV3Provider } from "firebase/app-check";
import { connectAuthEmulator, getAuth } from "firebase/auth";
import { connectFirestoreEmulator } from "firebase/firestore";
import { connectFunctionsEmulator, getFunctions } from "firebase/functions";

// Enable verbose Firestore logging in dev to surface permission/connection issues.
if (import.meta.env.DEV) {
  setLogLevel("debug");
}

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

const requiredKeys: Array<keyof typeof firebaseConfig> = [
  "apiKey",
  "authDomain",
  "projectId",
  "storageBucket",
  "messagingSenderId",
  "appId",
];

const missingKeys = requiredKeys.filter(
  (key) => !firebaseConfig[key] || firebaseConfig[key]?.length === 0
);

if (missingKeys.length > 0) {
  throw new Error(
    `Missing Firebase config values: ${missingKeys.join(
      ", "
    )}. Check your .env VITE_FIREBASE_* settings.`
  );
}

const app = initializeApp(firebaseConfig);

// Development only: `VITE_USE_EMULATORS=1 npm run dev` points the app at the
// local Firebase emulators (Auth 9099, Firestore 8080, Functions 5001) instead
// of the live project. Never active in a production build.
const useEmulators = import.meta.env.DEV && import.meta.env.VITE_USE_EMULATORS === "1";

if (import.meta.env.DEV && !useEmulators) {
  const debugToken = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN;
  // @ts-expect-error - runtime-only debug token on `self` for App Check (not present in TypeScript DOM types)
  self.FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken && debugToken.length > 0 ? debugToken : true;
}

// The emulators do not verify App Check tokens, but callables that enforce App
// Check still expect one, so hand them a placeholder in JWT shape.
const emulatorAppCheckToken = () => {
  const part = (value: object) =>
    btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const nowSeconds = Math.floor(Date.now() / 1000);
  return [
    part({ alg: "none", typ: "JWT" }),
    part({ sub: firebaseConfig.appId, iat: nowSeconds, exp: nowSeconds + 3600 }),
    "emulator",
  ].join(".");
};

// Initialize App Check without assigning the returned value to avoid unused variable.
initializeAppCheck(app, {
  provider: useEmulators
    ? new CustomProvider({
        getToken: async () => ({
          token: emulatorAppCheckToken(),
          expireTimeMillis: Date.now() + 3600_000,
        }),
      })
    : new ReCaptchaV3Provider(import.meta.env.VITE_RECAPTCHA_SITE_KEY),
  isTokenAutoRefreshEnabled: true,
});

export const db = getFirestore(app);
export const auth = getAuth(app);
export const functions = getFunctions(app, "us-central1");

if (useEmulators) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);
}

export default app;
