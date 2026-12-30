import { useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { HouseholdDTO } from "@homestock/shared";
import { Alert, Button, Card, Input, PageHeader } from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";
import { EmailVerificationBanner } from "../auth/AuthPages";

export function HouseholdOnboardingPage() {
  const { households, selectHousehold, refreshHouseholds } = useApp();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [name, setName] = useState("");
  const [timezone, setTimezone] = useState("Asia/Bangkok");
  const [token, setToken] = useState(searchParams.get("token") ?? "");
  const [creating, setCreating] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [message, setMessage] = useState<{ variant: "error" | "success"; text: string } | null>(null);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setMessage(null);
    try {
      const res = await apiRequest<HouseholdDTO>("/api/households", {
        method: "POST",
        body: JSON.stringify({ name, timezone }),
      });
      await refreshHouseholds();
      selectHousehold(res.data.id);
      navigate("/");
    } catch (err) {
      setMessage({
        variant: "error",
        text: err instanceof ApiClientError ? err.message : "Failed to create household",
      });
    } finally {
      setCreating(false);
    }
  };

  const handleAccept = async (e: FormEvent) => {
    e.preventDefault();
    if (accepting) return;
    setAccepting(true);
    setMessage(null);
    try {
      const res = await apiRequest<{ householdId: string }>(
        "/api/invitations/accept",
        {
          method: "POST",
          body: JSON.stringify({ token }),
        }
      );
      await refreshHouseholds();
      selectHousehold(res.data.householdId);
      navigate("/");
    } catch (err) {
      setMessage({
        variant: "error",
        text: err instanceof ApiClientError ? err.message : "Invalid invitation token",
      });
    } finally {
      setAccepting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 space-y-8">
      <PageHeader
        title="Households"
        subtitle="Select an existing household, create a new one, or join with an invitation."
      />
      <EmailVerificationBanner />
      {message && <Alert variant={message.variant} message={message.text} />}

      {households.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {households.map((h) => (
            <Card key={h.id} className="p-5 flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-stone-900">{h.name}</h3>
                <p className="text-xs text-stone-500">
                  {h.timezone} · Role: {h.role}
                </p>
              </div>
              <Button
                size="sm"
                onClick={() => {
                  selectHousehold(h.id);
                  navigate("/");
                }}
              >
                Open
              </Button>
            </Card>
          ))}
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Card className="p-6">
          <h2 className="text-base font-semibold mb-4">Create a Household</h2>
          <form onSubmit={handleCreate} className="space-y-4">
            <Input
              label="Household name"
              placeholder="e.g. Bangkok Home"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <Input
              label="Timezone (IANA)"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              required
            />
            <Button type="submit" className="w-full" disabled={creating}>
              {creating ? "Creating..." : "Create household"}
            </Button>
          </form>
        </Card>

        <Card className="p-6">
          <h2 className="text-base font-semibold mb-4">Join with Invitation</h2>
          <form onSubmit={handleAccept} className="space-y-4">
            <Input
              label="Invitation token"
              placeholder="Paste single-use invite token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              required
            />
            <Button type="submit" variant="secondary" className="w-full" disabled={accepting}>
              {accepting ? "Accepting..." : "Accept invitation"}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
