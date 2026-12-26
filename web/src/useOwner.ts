import { useEffect, useState } from "react";
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { DEVICE_ID, auth, db } from "./firebase";

// The security rules only let the owner read this (nonexistent) doc, so a successful read means "can edit".
// The owner's identity lives in the rules, never in the shipped bundle.
async function checkOwner() {
  const ref = doc(db, "devices", DEVICE_ID, "owner", "check");
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await getDoc(ref);
      return true;
    } catch {
      // Firestore can pick up a fresh sign-in a beat after the auth callback; retry once.
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  return false;
}

const QUIET = new Set(["auth/popup-closed-by-user", "auth/cancelled-popup-request"]);

function signInMessage(code: string) {
  if (code === "auth/operation-not-allowed" || code === "auth/configuration-not-found")
    return "Google sign-in isn't turned on for this project yet.";
  if (code === "auth/popup-blocked") return "The sign-in window was blocked. Allow pop-ups and try again.";
  return `Sign-in failed (${code || "unknown error"}). Try again.`;
}

export function useOwner() {
  const [user, setUser] = useState<User | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      onAuthStateChanged(auth, async (u) => {
        setUser(u);
        setCanEdit(false);
        if (u) setCanEdit(await checkOwner());
      }),
    [],
  );

  return {
    user,
    canEdit,
    error,
    // Called straight from the click handler so mobile browsers allow the pop-up.
    signIn: () => {
      setError(null);
      signInWithPopup(auth, new GoogleAuthProvider()).catch((e: { code?: string }) => {
        console.error("[auth] sign-in failed", e);
        if (!QUIET.has(e.code ?? "")) setError(signInMessage(e.code ?? ""));
      });
    },
    signOut: () => signOut(auth),
  };
}
