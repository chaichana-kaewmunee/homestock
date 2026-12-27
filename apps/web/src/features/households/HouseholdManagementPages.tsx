import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import type {
  AuditLogDTO,
  HouseholdMemberDTO,
  InvitationDTO,
} from "@homestock/shared";
import {
  Alert,
  Button,
  Card,
  Input,
  PageHeader,
  Select,
} from "../../components/ui/index";
import { apiRequest, ApiClientError } from "../../lib/api";
import { useApp } from "../../lib/context";

export function MembersPage() {
  const { activeHousehold } = useApp();
  const [members, setMembers] = useState<HouseholdMemberDTO[]>([]);
  const [invitations, setInvitations] = useState<InvitationDTO[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogDTO[]>([]);
  const [invitedEmail, setInvitedEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canManage =
    activeHousehold?.role === "owner" || activeHousehold?.role === "admin";

  const load = useCallback(async () => {
    if (!activeHousehold) return;
    const mRes = await apiRequest<HouseholdMemberDTO[]>(
      `/api/households/${activeHousehold.id}/members`
    );
    setMembers(mRes.data);

    if (canManage) {
      const [iRes, aRes] = await Promise.all([
        apiRequest<InvitationDTO[]>(
          `/api/households/${activeHousehold.id}/invitations`
        ),
        apiRequest<AuditLogDTO[]>(
          `/api/households/${activeHousehold.id}/audit-logs?pageSize=20`
        ),
      ]);
      setInvitations(iRes.data);
      setAuditLogs(aRes.data);
    }
  }, [activeHousehold, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold) return;
    setError(null);
    setCreatedToken(null);
    try {
      const res = await apiRequest<{
        invitation: InvitationDTO;
        inviteToken: string;
      }>(`/api/households/${activeHousehold.id}/invitations`, {
        method: "POST",
        body: JSON.stringify({ invitedEmail, role, expiresInDays: 7 }),
      });
      setInvitedEmail("");
      setCreatedToken(res.data.inviteToken);
      await load();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Failed to invite member"
      );
    }
  };

  const revokeInvite = async (id: string) => {
    if (!activeHousehold) return;
    await apiRequest(
      `/api/households/${activeHousehold.id}/invitations/${id}`,
      { method: "DELETE" }
    );
    await load();
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <PageHeader
        title="Members & Invitations"
        subtitle={activeHousehold?.name}
      />
      {error && <Alert message={error} />}
      {createdToken && (
        <Alert
          variant="success"
          message={`Invitation created! Share this one-time token: ${createdToken}`}
        />
      )}

      <Card className="p-6">
        <h2 className="text-base font-semibold mb-4">Household Members</h2>
        <div className="divide-y divide-stone-100">
          {members.map((m) => (
            <div key={m.userId} className="flex items-center justify-between py-3">
              <div>
                <div className="font-medium text-stone-900">{m.name}</div>
                <div className="text-xs text-stone-500">{m.email}</div>
              </div>
              <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-medium capitalize text-stone-700">
                {m.role}
              </span>
            </div>
          ))}
        </div>
      </Card>

      {canManage && (
        <>
          <Card className="p-6">
            <h2 className="text-base font-semibold mb-4">Invite Member</h2>
            <form onSubmit={handleInvite} className="grid gap-3 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-6">
                <Input
                  label="Email address"
                  type="email"
                  required
                  value={invitedEmail}
                  onChange={(e) => setInvitedEmail(e.target.value)}
                />
              </div>
              <div className="sm:col-span-3">
                <Select
                  label="Role"
                  value={role}
                  onChange={(e) => setRole(e.target.value as "member" | "admin")}
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </Select>
              </div>
              <div className="sm:col-span-3">
                <Button type="submit" className="w-full">
                  Send invite
                </Button>
              </div>
            </form>

            {invitations.length > 0 && (
              <div className="mt-5 divide-y divide-stone-100">
                {invitations.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between py-2.5 text-sm">
                    <div>
                      <span className="font-medium">{inv.invitedEmail}</span>
                      <span className="ml-2 text-xs text-stone-500">
                        ({inv.role}) ·{" "}
                        {inv.acceptedAt
                          ? "Accepted"
                          : inv.revokedAt
                            ? "Revoked"
                            : `Expires ${new Date(inv.expiresAt).toLocaleDateString()}`}
                      </span>
                    </div>
                    {!inv.acceptedAt && !inv.revokedAt && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => revokeInvite(inv.id)}
                      >
                        Revoke
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-6">
            <h2 className="text-base font-semibold mb-4">Audit Logs</h2>
            <div className="divide-y divide-stone-100 text-sm">
              {auditLogs.map((log) => (
                <div key={log.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <span className="font-mono text-xs bg-stone-100 px-2 py-0.5 rounded">
                      {log.action}
                    </span>
                    <span className="ml-2 text-stone-600">
                      {log.actorName ?? "System"}
                    </span>
                  </div>
                  <span className="text-xs text-stone-400">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

export function HouseholdSettingsPage() {
  const { activeHousehold, refreshHouseholds } = useApp();
  const navigate = useNavigate();
  const [name, setName] = useState(activeHousehold?.name ?? "");
  const [timezone, setTimezone] = useState(
    activeHousehold?.timezone ?? "Asia/Bangkok"
  );
  const [expiringSoonDays, setExpiringSoonDays] = useState(
    String(activeHousehold?.expiringSoonDays ?? 7)
  );
  const [message, setMessage] = useState<{ variant: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (activeHousehold) {
      setName(activeHousehold.name);
      setTimezone(activeHousehold.timezone);
      setExpiringSoonDays(String(activeHousehold.expiringSoonDays));
    }
  }, [activeHousehold]);

  const canUpdate =
    activeHousehold?.role === "owner" || activeHousehold?.role === "admin";
  const canDelete = activeHousehold?.role === "owner";

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeHousehold) return;
    setMessage(null);
    try {
      await apiRequest(`/api/households/${activeHousehold.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          timezone,
          expiringSoonDays: Number(expiringSoonDays),
        }),
      });
      await refreshHouseholds();
      setMessage({ variant: "success", text: "Household settings saved." });
    } catch (err) {
      setMessage({
        variant: "error",
        text: err instanceof ApiClientError ? err.message : "Save failed",
      });
    }
  };

  const handleDelete = async () => {
    if (!activeHousehold) return;
    if (!window.confirm("Delete this household and all its data?")) return;
    await apiRequest(`/api/households/${activeHousehold.id}`, {
      method: "DELETE",
    });
    await refreshHouseholds();
    navigate("/households");
  };

  return (
    <div className="max-w-2xl space-y-6">
      <PageHeader title="Household Settings" subtitle={activeHousehold?.name} />
      {message && <Alert variant={message.variant} message={message.text} />}
      <Card className="p-6">
        <form onSubmit={handleSave} className="space-y-4">
          <Input
            label="Household name"
            disabled={!canUpdate}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Input
            label="Timezone (IANA)"
            disabled={!canUpdate}
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            required
          />
          <Input
            label="Expiring soon threshold (days)"
            type="number"
            min="1"
            max="90"
            disabled={!canUpdate}
            value={expiringSoonDays}
            onChange={(e) => setExpiringSoonDays(e.target.value)}
            required
          />
          {canUpdate && <Button type="submit">Save settings</Button>}
        </form>
      </Card>

      {canDelete && (
        <Card className="p-6 border-rose-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-rose-800">
              Delete Household
            </h2>
            <p className="text-sm text-stone-500">
              Permanently remove this household and all associated items.
            </p>
          </div>
          <Button variant="danger" onClick={handleDelete}>
            Delete
          </Button>
        </Card>
      )}
    </div>
  );
}
