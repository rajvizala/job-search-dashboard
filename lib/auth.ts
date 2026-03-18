import type { NextAuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import { supabaseAdmin } from "@/lib/supabase";

export const authOptions: NextAuthOptions = {
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
      authorization: {
        params: {
          scope: [
            "openid",
            "email",
            "profile",
            "https://www.googleapis.com/auth/gmail.readonly",
          ].join(" "),
          access_type: "offline",
          prompt: "consent",
        },
      },
    }),
  ],
  callbacks: {
    async signIn({ user, account }) {
      console.info("[AUTH] signIn callback", {
        provider: account?.provider,
        hasEmail: Boolean(user.email),
        hasAccessToken: Boolean(account?.access_token),
        hasRefreshToken: Boolean(account?.refresh_token),
      });

      if (account?.provider === "google" && user.email) {
        const { error } = await supabaseAdmin
          .from("users")
          .upsert(
            {
              email: user.email,
              name: user.name,
              image: user.image,
              google_access_token: account.access_token,
              google_refresh_token: account.refresh_token,
              token_expires_at: account.expires_at
                ? new Date(account.expires_at * 1000).toISOString()
                : null,
            },
            { onConflict: "email" }
          );

        if (error) {
          console.error("[AUTH] Failed to upsert user", {
            email: user.email,
            code: error.code,
            message: error.message,
          });
          throw new Error(`Supabase upsert failed during sign-in: ${error.message}`);
        }

        console.info("[AUTH] User upserted", { email: user.email });
      }

      return true;
    },
    async jwt({ token, account }) {
      if (account?.access_token) {
        token.accessToken = account.access_token;
      }

      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.sub || session.user.id;
      }

      return session;
    },
  },
  pages: {
    signIn: "/",
  },
  secret: process.env.NEXTAUTH_SECRET,
};
