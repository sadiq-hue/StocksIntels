import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { ArrowRight, Bitcoin, Check, CreditCard, Landmark, Loader2, Lock, Shield, Smartphone, Wallet } from "lucide-react";
import { PublicBrandHeader, PublicBrandFooter } from "../../components/PublicBrandChrome";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { toast } from "sonner";
import { useAuth } from "../../auth/AuthContext";
import { authFetch } from "../../auth/tokenStore";
import { PLANS } from "../../data/plans";

const API_BASE = import.meta.env.VITE_API_URL || "/api";

// Developer-portal checkout. Kept separate from the app subscription page so
// developer plans charge their own price (e.g. API Pro is $49.83, not the app's
// $19.78 Pro) and return to the developer portal when finished.
export function DeveloperCheckoutPage() {
  const { planId } = useParams<{ planId: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, isLoading, refreshUser } = useAuth();

  const rawPlanId = String(planId || "").toLowerCase();
  const plan = PLANS.find((p) => p.id === rawPlanId) || null;
  const purchasable = Boolean(plan && !plan.customPricing && plan.monthlyPrice > 0);

  const [period, setPeriod] = useState<"monthly" | "yearly">(
    searchParams.get("period") === "yearly" ? "yearly" : "monthly"
  );
  const [paymentMethod, setPaymentMethod] = useState<"bachs" | "mpesa">("bachs");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [pollStatus, setPollStatus] = useState<"idle" | "waiting" | "failed">("idle");
  const [paymentRef, setPaymentRef] = useState("");
  const [checkingReturn, setCheckingReturn] = useState(false);

  const price = plan ? (period === "yearly" ? plan.yearlyPrice : plan.monthlyPrice) : 0;

  // Returning from the Bachs hosted checkout.
  useEffect(() => {
    if (!purchasable) return;
    const status = searchParams.get("bachs");
    if (status === "cancelled") {
      toast.error("Checkout was cancelled.");
      return;
    }
    if (status !== "success") return;
    const ref = searchParams.get("ref");
    setCheckingReturn(true);
    (async () => {
      try {
        if (ref) {
          await fetch(`${API_BASE}/payments/bachs-status?reference=${encodeURIComponent(ref)}`).catch(() => {});
        }
        await refreshUser();
        toast.success(`Subscription activated — welcome to ${plan!.name}!`);
        navigate(`/developers/api-keys?checkout=success${ref ? `&ref=${encodeURIComponent(ref)}` : ""}`, { replace: true });
      } finally {
        setCheckingReturn(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-white">
        <PublicBrandHeader />
        <main className="pt-28">
          <div className="flex min-h-[60vh] items-center justify-center">
            <Loader2 className="size-8 animate-spin text-[#0D7490]" />
          </div>
        </main>
        <PublicBrandFooter />
      </div>
    );
  }

  if (!user) {
    return (
      <Navigate
        to={`/developers/login?redirect=${encodeURIComponent(`/developers/checkout/${rawPlanId}`)}`}
        replace
      />
    );
  }

  if (!purchasable) {
    return <Navigate to="/developers/pricing" replace />;
  }

  const handleSubscribe = async () => {
    if (!plan || !user) return;
    setSubmitting(true);
    try {
      if (paymentMethod === "mpesa") {
        const cleaned = phoneNumber.replace(/\+/g, "").trim();
        if (!cleaned.match(/^(?:254|0)(7\d{8}|1\d{8,9})$/)) {
          toast.error("Enter a valid M-Pesa number (e.g. 254712345678 or 0110123456)");
          setSubmitting(false);
          return;
        }
        const formattedPhone = cleaned.startsWith("0") ? "254" + cleaned.slice(1) : cleaned;

        const res = await authFetch(`${API_BASE}/developer/checkout`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            planId: plan.id,
            period,
            provider: "mpesa",
            phoneNumber: formattedPhone,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
          throw new Error(data.detail?.error_message || data.error || "Payment initiation failed");
        }
        const ref = data.externalReference || data.reference;
        if (!ref) throw new Error("No payment reference returned");

        setPaymentRef(ref);
        setPollStatus("waiting");
        toast.success("STK Push sent — enter your M-Pesa PIN on your phone.");

        const MAX_ATTEMPTS = 40;
        for (let i = 0; i < MAX_ATTEMPTS; i++) {
          await new Promise((r) => setTimeout(r, 3000));
          const statusRes = await fetch(`${API_BASE}/payments/status?reference=${encodeURIComponent(ref)}`);
          const statusData = await statusRes.json().catch(() => ({}));
          const current = statusData.found
            ? statusData.status
            : statusData.providerSuccess
              ? "success"
              : String(statusData.providerStatus || "").toLowerCase();
          if (current === "success") {
            await refreshUser();
            toast.success(`Subscribed to ${plan.name} — your API key is ready.`);
            navigate("/developers/api-keys?checkout=success", { replace: true });
            return;
          }
          if (current === "failed") {
            setPollStatus("failed");
            throw new Error("Payment was declined. Please try again.");
          }
        }
        setPollStatus("failed");
        throw new Error("Payment confirmation timed out. Check your M-Pesa statement and try again.");
      }

      // Bachs hosted checkout (cards, mobile money and crypto).
      const res = await authFetch(`${API_BASE}/developer/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          planId: plan.id,
          period,
          provider: "bachs",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success || !data.checkoutUrl) {
        throw new Error(data.error || "Failed to create secure checkout");
      }
      window.location.href = data.checkoutUrl;
    } catch (error) {
      if (paymentMethod === "mpesa") setPollStatus("failed");
      toast.error(error instanceof Error ? error.message : "Checkout failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const planLabel = plan!.name;

  return (
    <div className="min-h-screen bg-white">
      <PublicBrandHeader />
      <main className="pt-28">
        <section className="mx-auto max-w-[1440px] px-5 py-12 sm:px-8 lg:px-12 border-b border-[#DCE5F0]">
          <Link
            to="/developers/pricing"
            className="mb-2 inline-flex items-center gap-1 text-sm text-[#52647A] hover:text-[#0D7490]"
          >
            ← Back to API pricing
          </Link>
          <h1 className="text-3xl font-extrabold tracking-[-0.02em] text-[#102B50]">Developer API checkout</h1>
          <p className="mt-2 text-[#52647A]">
            Subscribe to the <span className="font-semibold text-[#0D7490]">{planLabel}</span> plan. Your production API key
            is issued automatically after payment.
          </p>
        </section>

        <section className="mx-auto max-w-[1440px] px-5 py-12 sm:px-8 lg:px-12">
          <div className="grid gap-8 lg:grid-cols-3">
            {/* Order summary */}
            <Card className="border-[#DCE5F0] lg:col-span-1">
              <CardHeader>
                <CardTitle className="text-[#102B50]">{planLabel}</CardTitle>
                <p className="text-sm text-[#52647A]">{plan!.tagline}</p>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setPeriod("monthly")}
                    className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                      period === "monthly"
                        ? "border-[#0D7490] bg-[#0D7490]/5 text-[#0D7490]"
                        : "border-[#DCE5F0] text-[#52647A] hover:border-[#9EB6D0]"
                    }`}
                  >
                    Monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => setPeriod("yearly")}
                    className={`flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
                      period === "yearly"
                        ? "border-[#0D7490] bg-[#0D7490]/5 text-[#0D7490]"
                        : "border-[#DCE5F0] text-[#52647A] hover:border-[#9EB6D0]"
                    }`}
                  >
                    Yearly
                  </button>
                </div>

                <div className="border-y border-[#DCE5F0] py-4">
                  <div className="flex items-center justify-between">
                    <span className="text-[#52647A]">Billing period</span>
                    <span className="font-medium text-[#102B50]">{period === "yearly" ? "12 months" : "1 month"}</span>
                  </div>
                  <div className="mt-2 flex items-end justify-between">
                    <span className="font-semibold text-[#102B50]">Total due today</span>
                    <span className="text-3xl font-bold text-[#0D7490]">${price}</span>
                  </div>
                  <p className="mt-1 text-xs text-[#52647A]">
                    {plan!.requestsPerDay ? `${plan!.requestsPerDay.toLocaleString("en-US")} requests/day` : "Custom limits"}
                  </p>
                </div>

                <ul className="space-y-2">
                  {plan!.highlights.map((f) => (
                    <li key={f} className="flex items-start gap-2 text-sm text-[#52647A]">
                      <Check className="mt-0.5 size-4 shrink-0 text-green-600" />
                      {f}
                    </li>
                  ))}
                </ul>

                <p className="flex items-center gap-2 text-xs text-[#52647A]">
                  <Lock className="size-3.5" /> Secure 256-bit encrypted checkout
                </p>
              </CardContent>
            </Card>

            {/* Payment */}
            <Card className="border-[#DCE5F0] lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-[#102B50]">
                  <CreditCard className="size-5 text-[#0D7490]" /> Payment method
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {checkingReturn ? (
                  <div className="flex flex-col items-center gap-3 py-12 text-center">
                    <Loader2 className="size-8 animate-spin text-[#0D7490]" />
                    <p className="text-sm text-[#52647A]">Confirming your payment and activating your plan…</p>
                  </div>
                ) : pollStatus === "waiting" ? (
                  <div className="flex flex-col items-center gap-3 py-12 text-center">
                    <Loader2 className="size-8 animate-spin text-[#0D7490]" />
                    <p className="font-medium text-[#102B50]">Waiting for your M-Pesa PIN</p>
                    <p className="max-w-sm text-sm text-[#52647A]">
                      An STK push was sent to your phone. Enter your PIN to complete the payment. Reference:{" "}
                      <span className="font-mono">{paymentRef}</span>
                    </p>
                  </div>
                ) : pollStatus === "failed" ? (
                  <div className="flex flex-col items-center gap-3 py-12 text-center">
                    <Shield className="size-8 text-red-500" />
                    <p className="font-medium text-[#102B50]">Payment was not completed</p>
                    <p className="max-w-sm text-sm text-[#52647A]">
                      No charge was confirmed. You can try again with the same or a different payment method.
                    </p>
                    <Button variant="outline" onClick={() => setPollStatus("idle")}>
                      Try again
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => setPaymentMethod("bachs")}
                        className={`flex flex-col items-center gap-1.5 rounded-xl border-2 p-4 transition-colors ${
                          paymentMethod === "bachs"
                            ? "border-[#0D7490] bg-[#0D7490]/5"
                            : "border-[#DCE5F0] hover:border-[#9EB6D0]"
                        }`}
                      >
                        <Wallet className={`size-6 ${paymentMethod === "bachs" ? "text-[#0D7490]" : "text-[#52647A]"}`} />
                        <span className={`text-sm font-bold ${paymentMethod === "bachs" ? "text-[#0D7490]" : "text-[#52647A]"}`}>
                          Card / Mobile Money / Crypto
                        </span>
                        <span className="text-[10px] text-[#52647A]">Secure Bachs checkout</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentMethod("mpesa")}
                        className={`flex flex-col items-center gap-1.5 rounded-xl border-2 p-4 transition-colors ${
                          paymentMethod === "mpesa"
                            ? "border-[#0D7490] bg-[#0D7490]/5"
                            : "border-[#DCE5F0] hover:border-[#9EB6D0]"
                        }`}
                      >
                        <Landmark className={`size-6 ${paymentMethod === "mpesa" ? "text-[#0D7490]" : "text-[#52647A]"}`} />
                        <span className={`text-sm font-bold ${paymentMethod === "mpesa" ? "text-[#0D7490]" : "text-[#52647A]"}`}>
                          M-Pesa
                        </span>
                        <span className="text-[10px] text-[#52647A]">PayHero STK push</span>
                      </button>
                    </div>

                    {paymentMethod === "bachs" ? (
                      <div className="space-y-3 rounded-xl border border-teal-100 bg-teal-50 p-4">
                        <p className="text-sm text-teal-900">
                          You will be redirected to a secure checkout. Pay with a card, mobile money, or crypto — the
                          subscription activates automatically once payment is confirmed.
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-teal-800">
                          <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-1">
                            <CreditCard className="size-3.5" /> Visa / Mastercard
                          </span>
                          <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-1">
                            <Smartphone className="size-3.5" /> M-Pesa / Airtel
                          </span>
                          <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-1">
                            <Bitcoin className="size-3.5" /> USDT / USDC / ETH
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div>
                          <Label htmlFor="mpesa-phone" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-[#52647A]">
                            M-Pesa phone number
                          </Label>
                          <Input
                            id="mpesa-phone"
                            type="tel"
                            placeholder="254712345678"
                            value={phoneNumber}
                            onChange={(e) => setPhoneNumber(e.target.value)}
                          />
                        </div>
                        <p className="rounded-lg border border-emerald-100 bg-emerald-50 p-3 text-xs text-emerald-800">
                          You will receive an STK push. Enter your M-Pesa PIN to authorise the payment; your plan activates
                          as soon as it is confirmed.
                        </p>
                      </div>
                    )}

                    <Button
                      onClick={handleSubscribe}
                      disabled={submitting}
                      className="h-12 w-full gap-2"
                      size="lg"
                    >
                      {submitting ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}
                      {submitting ? "Starting checkout…" : `Pay $${price} and activate ${planLabel}`}
                      {!submitting && <ArrowRight className="size-4" />}
                    </Button>

                    <p className="text-center text-xs text-[#52647A]">
                      Need invoices or a custom Enterprise plan?{" "}
                      <Link to="/developers/pricing" className="font-medium text-[#0D7490] hover:underline">
                        See all plans
                      </Link>
                      .
                    </p>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </section>
      </main>
      <PublicBrandFooter />
    </div>
  );
}
