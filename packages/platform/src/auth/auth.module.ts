import { Module } from "@nestjs/common";
import { BcryptAuth } from "./bcrypt.auth";
import { ClerkModule } from "./clerk/clerk.module";
import { oauthAccessTokenVerifierProvider } from "./clerk/clerk-oauth.provider";

@Module({
  imports: [ClerkModule],
  providers: [BcryptAuth, oauthAccessTokenVerifierProvider],
  get exports() {
    return [...this.providers];
  },
})
export class AuthModule {}
