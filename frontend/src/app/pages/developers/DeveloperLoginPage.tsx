"use client";

import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useAuth } from "../../auth/AuthContext";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Card } from "../../components/ui/card";
import { Label } from "../../components/ui/label";
import { PublicBrandHeader, PublicBrandFooter } from "../../components/PublicBrandChrome";
import { toast } from "sonner";
import { AlertTriangle, ArrowRight, Loader2, Lock, Mail, User, KeyRound } from "lucide-react";

type AuthMode = "login" | "register" | "verify" | "forgot";

// Self-contained authentication for the Developer Portal so developers never
// need to visit the client application to sign in or create an account.
export function DeveloperLoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTo = searchParams.get("redirect") || "/developers/pricing";
  const { user, isLoading, login, sendVerificationCode, verifyEmailAndRegister, forgotPassword } = useAuth();

  const [mode, setMode] = useState<AuthMode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isLogin = mode === "login";
  const isRegister = mode === "register";
  const isVerify = mode === "verify";
  const isForgot = mode === "forgot";

  useEffect(() => {
    if (user && !isLoading) navigate(redirectTo, { replace: true });
  }, [user, isLoading, redirectTo, navigate]);

  const switchMode = (m: AuthMode) => { setError(null); setMode(m); };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (isLogin) {
        await login(email.trim(), password);
        toast.success("Signed in successfully");
        navigate(redirectTo, { replace: true });
      } else if (isRegister) {
        if (password.length < 8) throw new Error("Password must be at least 8 characters");
        if (password !== confirmPassword) throw new Error("Passwords do not match");
        await sendVerificationCode(email.trim());
        toast.success("Verification code sent to your email");
        setMode("verify");
      } else if (isVerify) {
        if (!fullName.trim()) throw new Error("Full name is required");
        if (otpCode.length < 6) throw new Error("Enter the 6-digit verification code");
        await verifyEmailAndRegister(fullName.trim(), email.trim(), password, otpCode);
        toast.success("Developer account created");
        navigate(redirectTo, { replace: true });
      } else if (isForgot) {
        await forgotPassword(email.trim());
        toast.success("Reset code sent to your email");
        setMode("login");
      }
    } catch (err: any) {
      setError(err?.message || "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const title = isLogin ? "Sign in to the Developer Portal"
    : isRegister ? "Create your developer account"
    : isVerify ? "Verify your email"
    : "Reset your password";

  return (
    <div className="min-h-screen bg-[#F5F8FC] flex flex-col">
      <PublicBrandHeader />
      <main className="flex-1 pt-28 pb-16 px-5">
        <div className="mx-auto w-full max-w-md">
          <div className="mb-6 text-center">
            <h1 className="text-2xl font-bold text-[#102B50]">StocksIntels Developer Portal</h1>
            <p className="mt-1 text-sm text-[#52647A]">Manage API keys, tiers and integrations — all in one place.</p>
          </div>

          <Card className="border-[#DCE5F0] p-6 sm:p-8">
            <h2 className="text-lg font-semibold text-[#102B50] mb-1">{title}</h2>
            <p className="text-sm text-[#52647A] mb-6">
              {isLogin ? "Sign in to generate and manage your API keys."
                : isRegister ? "Create an account to get your API key."
                : isVerify ? `Enter the 6-digit code sent to ${email}.`
                : "Enter your email to receive a reset code."}
            </p>

            {error && (
              <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-500 mt-0.5 shrink-0" />
                <p className="text-red-700 text-sm">{error}</p>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {!isVerify && (
                <div className="space-y-1.5">
                  <Label className="text-[#52647A] text-xs">Email Address</Label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input type="email" className="pl-9" placeholder="you@company.com" value={email}
                      onChange={(e) => setEmail(e.target.value)} required disabled={loading} autoComplete="email" />
                  </div>
                </div>
              )}

              {isVerify && (
                <div className="space-y-1.5">
                  <Label className="text-[#52647A] text-xs">Verification Code</Label>
                  <div className="relative">
                    <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input className="pl-9 tracking-[0.4em] font-mono text-center" placeholder="000000" value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))} maxLength={6}
                      required disabled={loading} />
                  </div>
                </div>
              )}

              {(isLogin || isRegister || isForgot) && (
                <div className="space-y-1.5">
                  <Label className="text-[#52647A] text-xs">Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input type={showPassword ? "text" : "password"} className="pl-9 pr-14" placeholder="********"
                      value={password} onChange={(e) => setPassword(e.target.value)} required
                      minLength={isRegister ? 8 : undefined} disabled={loading}
                      autoComplete={isLogin ? "current-password" : "new-password"} />
                    <button type="button" onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#52647A] hover:text-[#0D7490]">
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </div>
                </div>
              )}

              {isRegister && (
                <div className="space-y-1.5">
                  <Label className="text-[#52647A] text-xs">Confirm Password</Label>
                  <div className="relative">
                    <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input type={showPassword ? "text" : "password"} className="pl-9" placeholder="********"
                      value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)}
                      required minLength={8} disabled={loading} autoComplete="new-password" />
                  </div>
                  {confirmPassword && password !== confirmPassword && (
                    <p className="text-xs text-red-500">Passwords do not match</p>
                  )}
                </div>
              )}

              {isVerify && (
                <div className="space-y-1.5">
                  <Label className="text-[#52647A] text-xs">Full Name</Label>
                  <div className="relative">
                    <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input className="pl-9" placeholder="John Doe" value={fullName}
                      onChange={(e) => setFullName(e.target.value)} required disabled={loading} />
                  </div>
                </div>
              )}

              <Button type="submit" disabled={loading}
                className="w-full h-11 bg-[#2563A6] hover:bg-[#174A7E] text-white font-semibold rounded-xl">
                {loading ? <span className="flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Please wait...</span>
                  : isLogin ? <span className="flex items-center gap-2">Sign In <ArrowRight className="w-4 h-4" /></span>
                  : isRegister ? <span className="flex items-center gap-2">Create Account <ArrowRight className="w-4 h-4" /></span>
                  : isVerify ? <span className="flex items-center gap-2">Verify &amp; Create Account <ArrowRight className="w-4 h-4" /></span>
                  : <span className="flex items-center gap-2">Send Reset Code <ArrowRight className="w-4 h-4" /></span>}
              </Button>
            </form>

            <div className="mt-5 text-center text-sm text-[#52647A]">
              {isLogin && (
                <>
                  Don't have an account?{" "}
                  <button type="button" onClick={() => switchMode("register")} className="text-[#0D7490] font-semibold hover:underline">Create one</button>
                  <div className="mt-2">
                    <button type="button" onClick={() => switchMode("forgot")} className="text-xs text-[#52647A] hover:text-[#0D7490]">Forgot password?</button>
                  </div>
                </>
              )}
              {isRegister && (
                <>Already have an account?{" "}
                  <button type="button" onClick={() => switchMode("login")} className="text-[#0D7490] font-semibold hover:underline">Sign in</button></>
              )}
              {isVerify && (
                <button type="button" onClick={() => switchMode("register")} className="text-xs text-[#52647A] hover:text-[#0D7490]">Back</button>
              )}
              {isForgot && (
                <button type="button" onClick={() => switchMode("login")} className="text-xs text-[#52647A] hover:text-[#0D7490]">Back to sign in</button>
              )}
            </div>
          </Card>

          <p className="mt-6 text-center text-xs text-[#52647A]">
            <Link to="/developers" className="hover:text-[#0D7490]">← Back to Developer Portal</Link>
          </p>
        </div>
      </main>
      <PublicBrandFooter />
    </div>
  );
}
