import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { prisma } from "./db";
import { consumeVerificationToken } from "./github-device";

export const { handlers, signIn, signOut, auth } = NextAuth({
  trustHost: true,
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        deviceFlowToken: { label: "Device Flow Token", type: "text" },
      },
      async authorize(credentials) {
        if (!credentials?.deviceFlowToken) return null;

        const userId = consumeVerificationToken(
          credentials.deviceFlowToken as string
        );
        if (!userId) return null;

        const user = await prisma.user.findUnique({
          where: { id: userId },
        });
        if (!user) return null;

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image,
        };
      },
    }),
  ],
  session: {
    strategy: "jwt",
  },
  pages: {
    signIn: "/login",
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;

        // Check whether this user has GitHub connected (stored during device flow)
        const dbUser = await prisma.user.findUnique({
          where: { id: user.id as string },
          select: { githubId: true },
        });
        token.githubConnected = !!dbUser?.githubId;
      }
      return token;
    },

    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        (session as any).githubConnected = token.githubConnected ?? false;
      }
      return session;
    },
  },
});
