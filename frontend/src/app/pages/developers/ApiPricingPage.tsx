import { useState } from "react";
import { PublicBrandHeader, PublicBrandFooter } from "../../components/PublicBrandChrome";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ChevronRight, Check, X, Shield, Zap, Crown, ArrowRight, ExternalLink, Copy, Loader2, Building2, Send } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { PLANS, planById, API_DATA_COVERAGE, type CoverageCell } from "../../data/plans";
import { useAuth } from "../../auth/AuthContext";
import { authFetch } from "../../auth/tokenStore";
import { toast } from "sonner";

const apiPricingTiers = PLANS.filter(p => p.id !== 'core' && p.id !== 'pro' && p.id !== 'premium')
  .map(p => ({
    tier: p.name,
    requests: p.customPricing
      ? 'Custom'
      : p.requestsPerDay
        ? p.requestsPerDay.toLocaleString('en-US')
        : '—',
    websocket: p.features.some(f => f.text.includes('WebSocket') && f.included),
    features: p.features.filter(f => f.included).map(f => f.text),
    price: p.customPricing ? 'Custom' : p.monthlyPrice === 0 ? 'Free' : `$${p.monthlyPrice}/month`,
    popular: p.popular,
    planId: p.id,
    limited: p.id === 'free',
    custom: Boolean(p.customPricing),
  }));

function CoverageBadge({ cell }: { cell: CoverageCell }) {
  if (cell.level === "none") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8]">
        <X className="size-3.5 shrink-0" /> Not included
      </span>
    );
  }
  const partial = cell.level === "partial";
  return (
    <span className={`inline-flex items-start gap-1.5 text-xs leading-snug ${partial ? "text-amber-700" : "text-green-700"}`}>
      <Check className="mt-0.5 size-3.5 shrink-0" />
      <span>
        {partial && <span className="mr-1 font-medium">Partial:</span>}
        {cell.note}
      </span>
    </span>
  );
}

export function ApiPricingPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const [freeKey, setFreeKey] = useState<{ prefix: string; suffix: string; full_key: string } | null>(null);
  const [generatingFreeKey, setGeneratingFreeKey] = useState(false);
  const [enterpriseOpen, setEnterpriseOpen] = useState(false);
  const [sendingInquiry, setSendingInquiry] = useState(false);
  const [inquiry, setInquiry] = useState({ name: "", email: "", company: "", message: "" });

  const API_BASE = import.meta.env.VITE_API_URL || "/api";
  const renewalRequired = searchParams.get("expired") === "1"
    || searchParams.get("renew") === "1"
    || user?.subscription_status === "expired";

  const generateFreeKey = async () => {
    if (!user) {
      navigate("/developers/login?redirect=/developers/pricing");
      return;
    }
    setGeneratingFreeKey(true);
    try {
      const res = await authFetch(`${API_BASE}/users/${user.id}/api-keys`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "production" }),
      });
      if (res.ok) {
        const data = await res.json();
        setFreeKey(data.key);
        toast.success("Free production API key generated (1,000 requests/day)");
      } else {
        const err = await res.json().catch(() => ({}));
        console.error("Free key generation failed:", res.status, err);
        toast.error(err.error || `Failed to generate free key (${res.status})`);
      }
    } catch (err: any) {
      console.error("Free key generation error:", err);
      toast.error(
        err.message ||
        "Failed to generate free key. Check that the backend is running on port 3001 and you are logged in."
      );
    } finally {
      setGeneratingFreeKey(false);
    }
  };

  const handlePlanClick = (planId: string) => {
    const plan = planById(planId);
    if (!plan) return;

    // Where the developer should end up after choosing this plan.
    const destination = plan.customPricing || plan.id === "enterprise"
      ? "/developers/pricing"
      : plan.id === "free" || plan.monthlyPrice === 0
        ? "/developers/api-keys"
        : `/developers/checkout/${plan.id}`;

    // Enterprise is priced individually — collect a sales inquiry instead of
    // charging a fixed amount. Sales can be contacted without signing in.
    if (plan.customPricing || plan.id === "enterprise") {
      setInquiry({
        name: user?.full_name || "",
        email: user?.email || "",
        company: "",
        message: "We would like a custom Enterprise API plan (dedicated infrastructure, custom rate limits and SLA).",
      });
      setEnterpriseOpen(true);
      return;
    }
    // Not authenticated -> create/sign in first, then land on the chosen step.
    if (!user) {
      navigate(`/developers/login?redirect=${encodeURIComponent(destination)}`);
      return;
    }
    // Free tier: issue a free production key (1,000 requests/day)
    if (plan.id === "free" || plan.monthlyPrice === 0) {
      void generateFreeKey();
      return;
    }
    // Starter and Pro use the developer-portal checkout so the amount charged
    // always matches the developer plan (not the app's same-named plan).
    navigate(destination);
  };

  const submitEnterpriseInquiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inquiry.name.trim() || !inquiry.email.trim() || inquiry.message.trim().length < 10) {
      toast.error("Please provide your name, email and a short message.");
      return;
    }
    setSendingInquiry(true);
    try {
      const res = await fetch(`${API_BASE}/contact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: inquiry.name,
          email: inquiry.email,
          subject: "Enterprise API Plan Inquiry",
          message: `${inquiry.message}${inquiry.company ? `\n\nCompany: ${inquiry.company}` : ""}`,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to send inquiry");
      }
      toast.success("Inquiry sent — our team will contact you about Enterprise pricing.");
      setEnterpriseOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send inquiry");
    } finally {
      setSendingInquiry(false);
    }
  };

  return (
    <div className="min-h-screen bg-white">
      <PublicBrandHeader />
      <main className="pt-28">
        {/* Header */}
        <section className="mx-auto max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12 border-b border-[#DCE5F0]">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <Link to="/developers" className="text-sm text-[#52647A] hover:text-[#0D7490] mb-2 inline-flex items-center gap-1">
                <ChevronRight className="size-4 rotate-180" />
                Developer Portal
              </Link>
              <h1 className="text-3xl font-extrabold tracking-[-0.02em] text-[#102B50]">API Pricing</h1>
              <p className="mt-2 text-[#52647A]">Simple, transparent pricing for the StocksIntels Financial Intelligence API. Start free, scale as you grow.</p>
            </div>
            <Button asChild variant="outline">
              <Link to="/developers">← Back to Developer Portal</Link>
            </Button>
          </div>
        </section>

        {renewalRequired && (
          <section className="mx-auto max-w-[1440px] px-5 pt-10 sm:px-8 lg:px-12">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-5 py-4">
              <div className="flex items-start gap-3">
                <Shield className="size-5 text-amber-600 mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold text-amber-900">Your API subscription has ended</p>
                  <p className="text-sm text-amber-800">
                    Production requests are paused until you renew. Choose a plan below to reactivate access immediately.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                className="shrink-0"
                onClick={() => document.getElementById("plans")?.scrollIntoView({ behavior: "smooth", block: "start" })}
              >
                Choose a plan
              </Button>
            </div>
          </section>
        )}

        {/* Pricing Table */}
        <section id="plans" className="mx-auto max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12 scroll-mt-24">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead>
                <tr className="border-b border-[#DCE5F0]">
                  <th className="pb-3 font-semibold text-[#102B50]">Tier</th>
                  <th className="pb-3 font-semibold text-[#102B50] text-right">Requests/Day</th>
                  <th className="pb-3 font-semibold text-[#102B50] text-center">WebSocket</th>
                  <th className="pb-3 font-semibold text-[#102B50]">Key Features</th>
                  <th className="pb-3 font-semibold text-[#102B50] text-right">Price</th>
                </tr>
              </thead>
              <tbody>
                {apiPricingTiers.map((tier, i) => (
                  <tr key={i} className={`border-b border-[#DCE5F0]/50 ${tier.popular ? "bg-[#0D7490]/5" : ""}`}>
                    <td className="py-4 font-medium text-[#102B50]">
                      {tier.popular && <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-[#0D7490] text-white mr-2">Most Popular</span>}
                      {tier.limited && <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-amber-100 text-amber-700 mr-2">Limited</span>}
                      {tier.tier}
                    </td>
                    <td className="py-4 text-[#52647A] text-right">{tier.requests}</td>
                    <td className="py-4 text-center">
                      {tier.websocket ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-green-100 text-green-700">
                          ✅ Included
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-gray-100 text-gray-600">
                          ❌ Not included
                        </span>
                      )}
                    </td>
                    <td className="py-4 text-[#52647A]">{tier.features.slice(0, 3).join(", ")}{tier.features.length > 3 ? "…" : ""}</td>
                    <td className="py-4 font-semibold text-[#2563A6] text-right">{tier.price}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Feature Comparison Cards */}
          <div className="mt-16 grid gap-6 lg:grid-cols-4">
            {apiPricingTiers.map((tier, i) => (
              <Card key={i} className={`border-[#DCE5F0] ${tier.popular ? "border-[#0D7490] ring-1 ring-[#0D7490]" : ""}`}>
                {tier.popular && (
                  <div className="bg-[#0D7490] text-white px-4 py-1 text-center text-sm font-medium">
                    Most Popular
                  </div>
                )}
                {tier.limited && (
                  <div className="bg-amber-500 text-white px-4 py-1 text-center text-sm font-medium">
                    Limited
                  </div>
                )}
                <CardHeader>
                  <CardTitle className="text-[#102B50]">{tier.tier}</CardTitle>
                  <div className="mt-2 text-3xl font-bold text-[#0D7490]">{tier.price}</div>
                  <p className="text-sm text-[#52647A]">{tier.custom ? "Custom rate limits" : `${tier.requests} requests/day`}</p>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2">
                    {tier.features.map((f, idx) => (
                      <li key={idx} className="flex items-center gap-2 text-sm">
                        <Check className="size-4 text-green-600 flex-shrink-0" />
                        <span className="text-[#102B50]">{f}</span>
                      </li>
                    ))}
                  </ul>
                  <Button 
                    onClick={() => handlePlanClick(tier.planId)}
                    className="mt-6 w-full"
                    variant={tier.popular ? "default" : "outline"}
                    size="lg"
                    disabled={tier.limited && generatingFreeKey}
                  >
                    {tier.custom ? (
                      <>Contact Sales <ArrowRight className="ml-2 w-4 h-4" /></>
                    ) : tier.limited && generatingFreeKey ? (
                      <>Generating... <Loader2 className="ml-2 w-4 h-4 animate-spin" /></>
                    ) : (
                      <>Start {tier.tier} <ArrowRight className="ml-2 w-4 h-4" /></>
                    )}
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>

        {/* Dataset coverage */}
        <section className="mx-auto max-w-[1440px] px-5 pb-16 sm:px-8 lg:px-12">
          <div className="overflow-hidden rounded-2xl border border-[#DCE5F0]">
            <div className="border-b border-[#DCE5F0] bg-[#F5F8FC] px-5 py-4">
              <h2 className="text-xl font-bold text-[#102B50]">API data coverage</h2>
              <p className="mt-1 text-sm text-[#52647A]">
                Which market datasets each plan includes. All paid plans include the full REST API.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left">
                <thead>
                  <tr className="border-b border-[#DCE5F0] text-sm">
                    <th className="px-5 py-3 font-semibold text-[#102B50]">Dataset</th>
                    <th className="px-5 py-3 font-semibold text-[#102B50]">Free</th>
                    <th className="px-5 py-3 font-semibold text-[#102B50]">Starter</th>
                    <th className="px-5 py-3 font-semibold text-[#102B50]">Pro</th>
                    <th className="px-5 py-3 font-semibold text-[#102B50]">Enterprise</th>
                  </tr>
                </thead>
                <tbody>
                  {API_DATA_COVERAGE.map((row) => (
                    <tr key={row.category} className="border-b border-[#DCE5F0]/60 last:border-0">
                      <td className="px-5 py-4">
                        <p className="text-sm font-medium text-[#102B50]">{row.category}</p>
                        <p className="mt-0.5 text-xs text-[#52647A]">{row.description}</p>
                      </td>
                      <td className="px-5 py-4 align-top"><CoverageBadge cell={row.free} /></td>
                      <td className="px-5 py-4 align-top"><CoverageBadge cell={row.starter} /></td>
                      <td className="px-5 py-4 align-top"><CoverageBadge cell={row.pro} /></td>
                      <td className="px-5 py-4 align-top"><CoverageBadge cell={row.enterprise} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="mt-3 text-xs text-[#52647A]">
            Dataset access is enforced for production API keys. Sandbox keys can test every dataset, and anonymous
            website requests are unaffected. Enterprise plans can add custom feeds, higher limits and dedicated
            infrastructure.
          </p>
        </section>

        {/* Free Key Generated */}
        {freeKey && (
          <section className="mx-auto max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12">
            <Card className="border-amber-200 bg-amber-50">
              <CardContent className="p-6 sm:p-8">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div>
                    <h3 className="font-semibold text-[#102B50] mb-1">Free Production API Key Generated</h3>
                    <p className="text-sm text-[#52647A]">
                      Limited to 1,000 requests/day. Use on api.stocksintels.com.
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <code className="bg-white px-3 py-2 rounded font-mono text-sm text-[#102B50] border border-amber-200 flex-1 md:w-80 break-all">
                      {freeKey.full_key}
                    </code>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          navigator.clipboard.writeText(freeKey.full_key);
                          toast.success("API key copied to clipboard");
                        }}
                      >
                        <Copy className="size-4 mr-1" />
                        Copy
                      </Button>
                      <Button asChild size="sm">
                        <Link to="/developers/api-keys">
                          Manage API Keys <ArrowRight className="ml-2 w-4 h-4" />
                        </Link>
                      </Button>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          </section>
        )}

        {/* CTA */}
        <section className="mx-auto max-w-[1440px] px-5 py-16 sm:px-8 lg:px-12 text-center bg-[#F5F8FC] border-y border-[#DCE5F0]">
          <h2 className="text-3xl font-bold text-[#102B50]">Ready to Build?</h2>
          <p className="mt-4 text-lg text-[#52647A] max-w-xl mx-auto">
            Choose your tier and start integrating StocksIntels Financial Intelligence API today.
          </p>
          <div className="mt-8 flex justify-center gap-4">
            <Button onClick={() => handlePlanClick("starter")} size="lg">
              Start Starter <ArrowRight className="ml-2 w-4 h-4" />
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link to="/developers">Back to Developer Portal</Link>
            </Button>
          </div>
        </section>
      </main>

      {/* Enterprise inquiry modal */}
      {enterpriseOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-lg">
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle className="flex items-center gap-2 text-[#102B50]">
                  <Building2 className="size-5 text-[#0D7490]" />
                  Enterprise API plan
                </CardTitle>
                <p className="mt-1 text-sm text-[#52647A]">
                  Custom pricing, dedicated infrastructure and a tailored SLA. Tell us what you need and our team will respond.
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setEnterpriseOpen(false)} aria-label="Close">
                <X className="size-4" />
              </Button>
            </CardHeader>
            <CardContent>
              <form onSubmit={submitEnterpriseInquiry} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="ent-name" className="mb-1 block text-sm text-[#52647A]">Full name</Label>
                    <Input id="ent-name" value={inquiry.name} onChange={(e) => setInquiry(v => ({ ...v, name: e.target.value }))} required />
                  </div>
                  <div>
                    <Label htmlFor="ent-email" className="mb-1 block text-sm text-[#52647A]">Work email</Label>
                    <Input id="ent-email" type="email" value={inquiry.email} onChange={(e) => setInquiry(v => ({ ...v, email: e.target.value }))} required />
                  </div>
                </div>
                <div>
                  <Label htmlFor="ent-company" className="mb-1 block text-sm text-[#52647A]">Company (optional)</Label>
                  <Input id="ent-company" value={inquiry.company} onChange={(e) => setInquiry(v => ({ ...v, company: e.target.value }))} />
                </div>
                <div>
                  <Label htmlFor="ent-message" className="mb-1 block text-sm text-[#52647A]">What do you need?</Label>
                  <textarea
                    id="ent-message"
                    className="min-h-[110px] w-full rounded-lg border border-[#DCE5F0] bg-white px-3 py-2 text-sm text-[#102B50] outline-none focus:ring-2 focus:ring-[#0D7490]"
                    value={inquiry.message}
                    onChange={(e) => setInquiry(v => ({ ...v, message: e.target.value }))}
                    required
                  />
                </div>
                <div className="flex gap-3">
                  <Button type="button" variant="outline" className="flex-1" onClick={() => setEnterpriseOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" className="flex-1 gap-2" disabled={sendingInquiry}>
                    {sendingInquiry ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                    {sendingInquiry ? "Sending..." : "Send inquiry"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      <PublicBrandFooter />
    </div>
  );
}
