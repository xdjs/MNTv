// PROTOTYPE (iOS shell): MusicNerd login through Privy.
//
// Uses MusicNerdWeb's Privy app so one MusicNerd profile carries across the
// apps. Email login only: Google/Apple pop-ups don't work inside an iOS
// web view, and MusicNerdWeb is email-only too.
//
// The Privy state lives in a small store rather than a React context, so
// hooks such as useBookmarks can read it without requiring PrivyProvider
// (the web build doesn't mount it).
import { useEffect, type ReactNode } from "react";
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import { setPrivyAuth } from "./privyStore";

/** MusicNerdWeb's Privy app. Public identifier, not a secret. */
export const PRIVY_APP_ID = import.meta.env.VITE_PRIVY_APP_ID || "cmlzjxfrh00ak0cjvlap9d3gm";
/**
 * MNTV's own app client in that Privy app ("MNTV iOS"). The app's default
 * web client keeps logins in HttpOnly cookies on musicnerd.net, which an iOS
 * web view can't use, so Privy never gave MNTV an access token. This client
 * has no cookie domain, so the token comes back to the app. Same app, same
 * users. Public identifier, not a secret.
 */
export const PRIVY_CLIENT_ID = import.meta.env.VITE_PRIVY_CLIENT_ID || "client-WY6W53j4q1dvp15KJx1zc88MivQTj6NJ66VEUUFT7e34S";

function PrivyBridge() {
  const { ready, authenticated, user, login, logout, getAccessToken } = usePrivy();
  const email = user?.email?.address ?? null;
  useEffect(() => {
    setPrivyAuth({ ready, authenticated, email, login: () => login(), logout, getAccessToken });
  }, [ready, authenticated, email, login, logout, getAccessToken]);
  return null;
}

export function MusicNerdPrivyProvider({ children }: { children: ReactNode }) {
  return (
    <PrivyProvider
      appId={PRIVY_APP_ID}
      clientId={PRIVY_CLIENT_ID}
      config={{
        loginMethods: ["email"],
        appearance: { theme: "dark", accentColor: "#FB57C0", landingHeader: "Log in to MusicNerd" },
        embeddedWallets: { ethereum: { createOnLogin: "off" }, solana: { createOnLogin: "off" } },
      }}
    >
      <PrivyBridge />
      {children}
    </PrivyProvider>
  );
}
